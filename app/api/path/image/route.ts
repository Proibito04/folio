import { fail, local } from '../../../../lib/local'
import { courseOf, saveImage } from '../../../../lib/generate'
import { teachingPage } from '../../../../lib/source-eligibility'

// Pages are drawn by the browser, which already has PDF.js, and stored here so
// that lessons can use the diagrams that text extraction misses.
export async function POST(req: Request) {
  if (!local(req)) return fail('Only local uploads are allowed.', 403)
  const params = new URL(req.url).searchParams
  const source = params.get('source') || ''
  const page = Number(params.get('page'))
  try {
    const data = Buffer.from(await req.arrayBuffer())
    const course = courseOf(params.get('book') || '')
    if (!teachingPage(course, { sourceId: source, page })) return fail('Pagina non trovata.', 404)
    if (data.length > 3 * 1024 * 1024 || data[0] !== 0xff || data[1] !== 0xd8)
      return fail('Immagine non valida.')
    saveImage(source, page, data)
    return Response.json({ saved: true })
  } catch {
    return fail('Immagine non salvata.')
  }
}
