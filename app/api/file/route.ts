import { database, local, fail } from '../../../lib/local'
export async function POST(req: Request) {
  if (!local(req)) return fail('Only local uploads are allowed.', 403)
  const id = new URL(req.url).searchParams.get('id')
  if (!id || id.length > 100) return fail('Invalid file reference')
  const data = Buffer.from(await req.arrayBuffer())
  if (data.length > 64 * 1024 * 1024 || !data.subarray(0, 1024).includes('%PDF-'))
    return fail('Please choose a PDF under 64 MB.')
  database().prepare('INSERT INTO files VALUES (?,?)').run(id, data)
  return Response.json({ id })
}
export function GET(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const id = new URL(req.url).searchParams.get('id') || ''
  const row = database().prepare('SELECT data FROM files WHERE id=?').get(id)
  if (!row) return fail('PDF unavailable', 404)
  return new Response(new Uint8Array(row.data as Uint8Array), {
    headers: {
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="source.pdf"',
    },
  })
}
