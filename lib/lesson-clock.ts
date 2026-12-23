import { checkpointPlace, closeRun } from './session'
import type { Completion, Notebook, Workspace } from './types'

export type LessonKind = 'place' | 'session'
export const checkpointSeconds = 30

/** Keep fractions across pauses. A delayed callback just reads a longer interval. */
export class LessonClock {
  private total: number
  private since?: number

  constructor(seconds: number) {
    this.total = seconds * 1000
  }

  milliseconds(now: number) {
    return this.total + (this.since === undefined ? 0 : Math.max(0, now - this.since))
  }

  setRunning(active: boolean, now: number) {
    if (active) this.since ??= now
    else {
      this.total = this.milliseconds(now)
      this.since = undefined
    }
  }

  reconcile(ms: number, now: number, paused = false) {
    if (!Number.isFinite(ms) || ms < 0) return
    // An older save can arrive while we're still studying. A server-side pause,
    // however, ends the interval even if we only learned of it on the next save.
    const elapsed = this.milliseconds(now)
    if (ms <= elapsed && !(paused && elapsed - ms >= 1000)) return
    this.total = ms
    if (this.since !== undefined) this.since = now
  }
}

/** Apply a checkpoint to the latest draft. Cleanup may run after a pause, finish or reset. */
export function timePatch(book: Notebook, kind: LessonKind, id: string, seconds: number) {
  const { place, session } = book
  if (kind === 'place' && place?.id === id && !place.paused && seconds > place.seconds)
    return { place: checkpointPlace(place, seconds) }
  if (kind === 'session' && session?.id === id && !session.paused && seconds > session.elapsed)
    return { session: { ...session, elapsed: seconds } }
}

/** Close a finished lesson and keep its duration, in one save. Once it is closed, repeating this changes nothing. */
export function finishPatch(
  book: Notebook,
  kind: LessonKind,
  done: Pick<Completion, 'id' | 'title' | 'day' | 'seconds'>,
): Partial<Notebook> | undefined {
  const { place, studied = 0, completions = [] } = book
  if (book[kind]?.id !== done.id || completions.some((c) => c.id === done.id)) return
  return {
    ...(kind === 'place' ? { place: undefined } : { session: undefined }),
    studied: studied + done.seconds,
    ...(kind === 'place' && place?.plan
      ? {
          runs: [
            ...(book.runs ?? []),
            closeRun(place, book.course.attempts, done.day, done.seconds, 'finished'),
          ],
        }
      : {}),
    completions: [
      ...completions,
      {
        ...done,
        kind: kind === 'place' ? place!.kind : 'session',
        ...(kind === 'session' &&
        book.session?.activities.length &&
        book.session.activities.every((a) => a.kind === 'review')
          ? { reviewOnly: true }
          : {}),
      },
    ],
  }
}

// Only used after a revision conflict. A checkpoint can be safely replayed on top
// of an edit, but conflicting edits still need Folio's normal reload prompt.
function withoutTimes(workspace: Workspace) {
  return JSON.stringify({
    ...workspace,
    // SQLite's progress patch can reorder these fields.
    books: workspace.books.map(({ session, place, mock, time, studied, completions, runs, ...book }) => ({
      ...book,
      session: session && { ...session, elapsed: 0 },
      place: place && { ...place, seconds: 0, timing: undefined },
      mock,
      time,
      studied,
      completions,
      runs,
    })),
  })
}

export function reconcileClocks(base: Workspace, local: Workspace, remote: Workspace) {
  const before = withoutTimes(base)
  const mine = withoutTimes(local)
  // The server can already have this edit, such as an interruption whose response was lost.
  const localClock = mine === before || mine === withoutTimes(remote)
  if (!localClock && withoutTimes(remote) !== before) return
  const target = localClock ? remote : local
  const source = localClock ? local : remote
  let changed = false
  const books = target.books.map((book) => {
    const other = source.books.find((b) => b.id === book.id)
    const { place, session } = other ?? {}
    const p = place && timePatch(book, 'place', place.id, place.seconds)
    // Keep the winning clock's attribution. The edit can already point at the
    // next question, which did not receive any of the clock-only interval.
    if (p?.place && place?.timing) p.place.timing = place.timing
    const s = session && timePatch(book, 'session', session.id, session.elapsed)
    if (!p && !s) return book
    changed = true
    return { ...book, ...p, ...s }
  })
  return changed ? { ...target, books } : target
}
