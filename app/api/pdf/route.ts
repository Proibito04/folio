import { explain } from '../../../lib/generate'
import { makeHandout } from '../../../lib/handout'
import { fail, local } from '../../../lib/local'
import { attachment, printPdf } from '../../../lib/print'

export async function GET(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const params = new URL(req.url).searchParams
  try {
    const { title, parts } = makeHandout(params.get('book') || '', params.getAll('module'), false)
    if (!parts.length) return fail('Nessuna lezione pronta da scaricare.', 404)
    const pdf = await printPdf('/print?' + params, req.signal)
    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'private, no-store',
        'Content-Disposition': attachment(title),
      },
    })
  } catch (error) {
    return fail(explain(error), 500)
  }
}
