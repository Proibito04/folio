import { z } from 'zod'
import { database, local, fail } from '../../../lib/local'
import { demoCourse } from '../../../lib/sample'
import { localDay } from '../../../lib/dates'
import { repairSymbols } from '../../../lib/materials'
import type { Workspace, Notebook } from '../../../lib/types'

export function GET(req: Request) {
  if (!local(req)) return fail('Open Folio on this computer.', 403)
  const db = database()
  let row = db.prepare('SELECT * FROM state WHERE id=1').get()
  if (!row) {
    const sample: Workspace = {
      current: 'sample',
      books: [{ id: 'sample', sample: true, course: demoCourse(localDay()) }],
    }
    row = db.prepare('INSERT INTO state VALUES(1,1,?) RETURNING *').get(JSON.stringify(sample))!
  }
  const workspace: Workspace = JSON.parse(row.data as string)
  // Saved with the next change to the course. Until then every load gives the same result.
  workspace.books = workspace.books.map((b) => ({ ...b, course: repairSymbols(b.course) }))
  return Response.json({ rev: row.rev, workspace }, { headers: { 'Cache-Control': 'no-store' } })
}
interface Save {
  rev: number
  workspace?: Workspace
  progress?: Pick<Notebook, 'session' | 'place' | 'mock' | 'time' | 'studied' | 'completions'>
  id?: string
  index?: number
}

// Check both save formats. A pause can arrive while a full answer save is queued.
// Older sessions without a pause flag are still active.
const lesson = z.object({ id: z.string().min(1), paused: z.boolean().optional() })
const seconds = z.number().nonnegative()
const checkpoint = z.object({
  session: lesson.extend({ elapsed: seconds }).optional(),
  place: lesson
    .extend({
      kind: z.enum(['study', 'review']),
      step: z.number().int().nonnegative(),
      parts: z.array(z.string()),
      exercises: z.array(z.string()),
      seconds,
      stepStarted: seconds.optional(),
      draft: z.string().optional(),
    })
    .optional(),
  completions: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(['study', 'review', 'session']),
        title: z.string().optional(),
        day: z.string(),
        seconds,
      }),
    )
    .optional(),
})

export async function POST(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const { rev, workspace, progress, index, id }: Save = (await req.json().catch(() => null)) ?? {}
  if (!Number.isInteger(rev)) return fail('Invalid revision')
  const db = database()
  let changed
  if (progress && index !== undefined && Number.isSafeInteger(index) && index >= 0 && id) {
    if (!checkpoint.safeParse(progress).success) return fail('Invalid lesson progress')
    const path = '$.books[' + index + ']'
    // Patch just this notebook, including removals when a session finishes.
    const delta = JSON.stringify({
      session: progress.session ?? null,
      place: progress.place ?? null,
      mock: progress.mock ?? null,
      time: progress.time ?? null,
      studied: progress.studied ?? null,
      // Only sent when a lesson is finished. Otherwise the saved ones stay.
      completions: progress.completions,
    })
    changed = db
      .prepare(
        `UPDATE state SET data=json_set(data,?,json_patch(json_remove(json_extract(data,?),'$.session','$.place','$.mock','$.time'),?)), rev=rev+1
      WHERE id=1 AND rev=? AND json_extract(data,?)=?`,
      )
      .run(path, path, delta, rev, path + '.id', id)
  } else if (Array.isArray(workspace?.books) && workspace.books.some((b) => b?.id === workspace.current)) {
    if (workspace.books.some((b) => !checkpoint.safeParse(b).success)) return fail('Invalid lesson progress')
    changed = db
      .prepare('UPDATE state SET data=?, rev=rev+1 WHERE id=1 AND rev=?')
      .run(JSON.stringify(workspace), rev)
  } else return fail('Invalid course')
  if (!changed.changes)
    return fail('Another tab changed this course. Reload to see the latest saved version.', 409)
  return Response.json({ rev: rev + 1 })
}
