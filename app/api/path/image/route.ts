import { database, fail, local } from '../../../../lib/local'
import { courseOf, saveImage } from '../../../../lib/generate'
import { teachingPage } from '../../../../lib/source-eligibility'

// A cached page can outlive its eligibility, for example after a mock is added.
function pageOf(req: Request) {
  const params = new URL(req.url).searchParams
  const sourceId = params.get('source') || ''
  const page = Number(params.get('page'))
  if (!sourceId || !Number.isSafeInteger(page) || page < 1) return
  try {
    const course = courseOf(params.get('book') || '')
    const ref = { sourceId, page }
    if (teachingPage(course, ref)) return ref
  } catch {
    // The course may have been deleted since the lesson was opened.
  }
}

export function GET(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const ref = pageOf(req)
  const row =
    ref && database().prepare('SELECT data FROM images WHERE source=? AND page=?').get(ref.sourceId, ref.page)
  if (!row) return fail('Immagine non disponibile.', 404)
  return new Response(new Uint8Array(row.data as Uint8Array), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' },
  })
}

// Pages are drawn by the browser, which already has PDF.js, and stored here so
// that lessons can use the diagrams that text extraction misses.
export async function POST(req: Request) {
  if (!local(req)) return fail('Only local uploads are allowed.', 403)
  try {
    const data = Buffer.from(await req.arrayBuffer())
    const ref = pageOf(req)
    if (!ref) return fail('Pagina non trovata.', 404)
    if (data.length > 3 * 1024 * 1024 || data[0] !== 0xff || data[1] !== 0xd8)
      return fail('Immagine non valida.')
    saveImage(ref.sourceId, ref.page, data)
    return Response.json({ saved: true })
  } catch {
    return fail('Immagine non salvata.')
  }
}
