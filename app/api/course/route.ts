import { z } from 'zod'
import { jobsOf, readPath } from '../../../lib/generate'
import { database, fail, local } from '../../../lib/local'
import { repairSymbols } from '../../../lib/materials'
import type { Notebook, Workspace } from '../../../lib/types'

const request = z.object({
  action: z.enum(['reset', 'delete']),
  book: z.string().min(1).max(100),
  rev: z.number().int(),
})

/** Same settings and materials, without anything derived from them or studied. */
const restarted = ({ id, sample, course }: Notebook): Notebook => ({
  id,
  sample,
  course: {
    ...course,
    guided: undefined,
    scopes: undefined,
    objectives: [],
    attempts: [],
    sources: course.sources.map((s) => ({
      ...s,
      questions: s.questions.map((q) => ({ ...q, objectiveIds: [] })),
    })),
  },
})

class Refused extends Error {}

export async function POST(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const parsed = request.safeParse(await req.json().catch(() => undefined))
  if (!parsed.success) return fail('Invalid request')
  const { action, book, rev } = parsed.data
  // A running job would write its modules back after they are removed.
  if (jobsOf(book).jobs.length)
    return fail('Folio is still generating content for this course. Try again when it finishes.', 409)
  const db = database()
  // Everything a course owns goes in one step, so a failure leaves it intact.
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare('SELECT data FROM state WHERE id=1 AND rev=?').get(rev)
    if (!row) throw new Refused('Another tab changed this course. Reload to see the latest saved version.')
    const workspace: Workspace = JSON.parse(row.data as string)
    workspace.books = workspace.books.map((b) => ({ ...b, course: repairSymbols(b.course) }))
    const found = workspace.books.find((b) => b.id === book)
    if (!found) throw new Refused('Course not found. Reload the page.')
    const others = workspace.books.filter((b) => b.id !== book)
    if (action === 'delete' && !others.length)
      throw new Refused('This is your only course. Create another one before deleting it.')

    db.prepare('DELETE FROM contents WHERE book=?').run(book)
    let next: Workspace
    if (action === 'delete') {
      next = { current: workspace.current === book ? others[0].id : workspace.current, books: others }
      db.prepare('DELETE FROM paths WHERE book=?').run(book)
      for (const { id } of found.course.sources) {
        db.prepare('DELETE FROM files WHERE id=?').run(id)
        db.prepare('DELETE FROM images WHERE source=?').run(id)
      }
    } else {
      next = { ...workspace, books: workspace.books.map((b) => (b === found ? restarted(b) : b)) }
      // Permission to use the model, the chosen models and their reasoning are settings too.
      const { consent, models, efforts, lang, answerLang } = readPath(book)
      const kept = JSON.stringify({ consent, models, efforts, lang, answerLang })
      db.prepare('UPDATE paths SET data=? WHERE book=?').run(kept, book)
    }
    db.prepare('UPDATE state SET data=?, rev=rev+1 WHERE id=1').run(JSON.stringify(next))
    db.exec('COMMIT')
    return Response.json({ rev: rev + 1, workspace: next }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    db.exec('ROLLBACK')
    if (error instanceof Refused) return fail(error.message, 409)
    throw error
  }
}
