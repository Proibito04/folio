import { annotationList } from '../../../lib/annotation-schema'
import { validFollowUpCount } from '../../../lib/choices'
import { readContents } from '../../../lib/generate'
import { validQuickSave } from '../../../lib/review'
import { scopeState } from '../../../lib/scope-schema'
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
  workspace.books = workspace.books.map((b) => {
    const course = repairSymbols(b.course)
    const reviews = new Set(b.completions?.filter((c) => c.kind === 'review').map((c) => c.id))
    return {
      ...b,
      course: reviews.size
        ? {
            ...course,
            attempts: course.attempts.map((a) =>
              !a.origin && reviews.has(a.sessionId) ? { ...a, origin: 'review' as const } : a,
            ),
          }
        : course,
    }
  })
  return Response.json({ rev: row.rev, workspace }, { headers: { 'Cache-Control': 'no-store' } })
}
interface Save {
  rev: number
  workspace?: Workspace
  progress?: Pick<Notebook, 'session' | 'place' | 'mock' | 'time' | 'studied' | 'completions' | 'runs'>
  id?: string
  index?: number
}

// Check both save formats. A pause can arrive while a full answer save is queued.
// Older sessions without a pause flag are still active.
const lesson = z.object({ id: z.string().min(1), paused: z.boolean().optional() })
const seconds = z.number().nonnegative()
const unique = (values: { id: string }[]) => new Set(values.map((s) => s.id)).size === values.length
const plan = z
  .array(
    z.object({
      id: z.string().min(1),
      part: z.string().optional(),
      exerciseId: z.string().optional(),
      objectiveId: z.string().optional(),
      phase: z.enum(['inline', 'practice', 'review', 'quick', 'recap', 'pending', 'read', 'break', 'oral']),
      seconds,
      required: z.boolean(),
      reason: z.string().optional(),
    }),
  )
  .refine(unique)
const timing = z.record(z.string(), seconds)
const itemIds = z.array(z.string().min(1))
const inputs = z.record(
  z.string(),
  z.object({
    draft: z.string().optional(),
    consulted: z.boolean().optional(),
    hint: z.boolean().optional(),
    solution: z.boolean().optional(),
    retryStarted: seconds.optional(),
    beforeOptions: seconds.optional(),
    response: z
      .object({
        selected: z.array(z.number().int().nonnegative()).optional(),
        moreSelected: z
          .array(z.array(z.number().int().min(0).max(5)).max(6))
          .refine(validFollowUpCount)
          .optional(),
        texts: z.array(z.string()).optional(),
        truth: z.boolean().optional(),
      })
      .optional(),
  }),
)
const checkpoint = z.object({
  course: z.object({ annotations: annotationList.optional(), scopes: scopeState.optional() }).optional(),
  runs: z
    .array(
      z.object({
        id: z.string().min(1),
        day: z.string(),
        status: z.enum(['finished', 'interrupted', 'expired']),
        seconds,
        elapsed: seconds,
        planned: seconds,
        kind: z.enum(['study', 'review']),
        purpose: z.enum(['baseline', 'remaining', 'recap']).optional(),
        steps: plan,
        timing,
        missed: itemIds,
        assistedItems: itemIds.optional(),
        exposedItems: itemIds.optional(),
        unfinished: inputs.optional(),
      }),
    )
    .refine(unique)
    .optional(),
  session: lesson.extend({ elapsed: seconds }).optional(),
  place: lesson
    .extend({
      kind: z.enum(['study', 'review']),
      step: z.number().int().nonnegative(),
      parts: z.array(z.string()),
      exercises: z.array(z.string()),
      seconds,
      stepStarted: seconds.optional(),
      plan: plan.optional(),
      timing: timing.optional(),
      minutes: seconds.optional(),
      startedAt: seconds.optional(),
      deadline: seconds.optional(),
      breakAt: seconds.optional(),
      breakUntil: seconds.optional(),
      elapsedBefore: seconds.optional(),
      exitedAt: seconds.optional(),
      exposedItems: itemIds.optional(),
      optionsPilot: z.boolean().optional(),
      inputs: inputs.optional(),
      draft: z.string().optional(),
    })
    .optional(),
  completions: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(['study', 'review', 'session']),
        reviewOnly: z.boolean().optional(),
        title: z.string().optional(),
        day: z.string(),
        seconds,
      }),
    )
    .refine(unique)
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
      runs: progress.runs,
    })
    changed = db
      .prepare(
        `UPDATE state SET data=json_set(data,?,json_patch(json_remove(json_extract(data,?),'$.session','$.place','$.mock','$.time'),?)), rev=rev+1
      WHERE id=1 AND rev=? AND json_extract(data,?)=?`,
      )
      .run(path, path, delta, rev, path + '.id', id)
  } else if (Array.isArray(workspace?.books) && workspace.books.some((b) => b?.id === workspace.current)) {
    if (workspace.books.some((b) => !checkpoint.safeParse(b).success)) return fail('Invalid lesson progress')
    const row = db.prepare('SELECT data FROM state WHERE id=1 AND rev=?').get(rev)
    if (!row) return fail('Another tab changed this course. Reload to see the latest saved version.', 409)
    if (!validQuickSave(JSON.parse(row.data as string), workspace, localDay(), readContents))
      return fail('Verifica scaduta o già registrata. Ricarica il corso.', 409)
    changed = db
      .prepare('UPDATE state SET data=?, rev=rev+1 WHERE id=1 AND rev=?')
      .run(JSON.stringify(workspace), rev)
  } else return fail('Invalid course')
  if (!changed.changes)
    return fail('Another tab changed this course. Reload to see the latest saved version.', 409)
  return Response.json({ rev: rev + 1 })
}
