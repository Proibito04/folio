import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finishPatch, LessonClock, reconcileClocks, timePatch } from '../lib/lesson-clock'
import type { Place, Workspace } from '../lib/types'

test('a late callback reads all elapsed time and repeated hide/show events preserve fractions', () => {
  const clock = new LessonClock(6)
  clock.setRunning(true, 100)
  clock.setRunning(true, 750)
  assert.equal(clock.milliseconds(13450), 19350)
  clock.setRunning(false, 13600)
  clock.setRunning(false, 40000)
  assert.equal(clock.milliseconds(95000), 19500)
  clock.setRunning(true, 96000)
  assert.equal(clock.milliseconds(96500), 20000)
})

test('stale saves cannot rewind the clock and a newer checkpoint becomes the new baseline', () => {
  const clock = new LessonClock(0)
  clock.setRunning(true, 500)
  clock.reconcile(30000, 32800)
  assert.equal(clock.milliseconds(32800), 32300)
  clock.reconcile(70000, 33000)
  assert.equal(clock.milliseconds(34400), 71400)
  clock.setRunning(false, 34500)
  clock.reconcile(80000, 35000)
  assert.equal(clock.milliseconds(95000), 80000)
})

function workspace(changes: Partial<Place> = {}): Workspace {
  return {
    current: 'book',
    books: [
      {
        id: 'book',
        course: {
          name: 'Course',
          examDate: '',
          minutes: 30,
          format: '',
          objectives: [],
          sources: [],
          attempts: [],
        },
        place: { id: 'lesson', kind: 'study', parts: ['p'], exercises: [], step: 0, seconds: 0, ...changes },
      },
    ],
  }
}

test('checkpoints only advance the matching lesson and retain the current step and draft', () => {
  const [book] = workspace({ step: 3, seconds: 42, draft: 'latest' }).books
  assert.deepEqual(timePatch(book, 'place', 'lesson', 45), { place: { ...book.place, seconds: 45 } })
  assert.equal(timePatch(book, 'place', 'lesson', 42), undefined)
  assert.equal(timePatch(book, 'place', 'other', 51), undefined)
  const paused = { ...book, place: { ...book.place!, paused: true } }
  assert.equal(timePatch(paused, 'place', 'lesson', 51), undefined)
  assert.equal(timePatch({ ...book, place: undefined }, 'place', 'lesson', 51), undefined)
})

test('a revision conflict can combine a clock with an edit, never two conflicting drafts', () => {
  const base = workspace()
  const tick = workspace({ seconds: 30 })
  const edited = workspace({ step: 1, seconds: 20, draft: 'answer' })
  const expected = workspace({ step: 1, seconds: 30, draft: 'answer' })
  assert.deepEqual(reconcileClocks(base, tick, edited), expected)
  assert.deepEqual(reconcileClocks(base, edited, tick), expected)
  assert.equal(reconcileClocks(base, edited, workspace({ draft: 'different' })), undefined)
})

test('a remote reading checkpoint keeps its phase after the local cursor changes', () => {
  const plan: NonNullable<Place['plan']> = [
    { id: 'read', phase: 'read', required: true, seconds: 600 },
    { id: 'q', phase: 'practice', required: true, seconds: 60, exerciseId: 'q' },
  ]
  const base = workspace({ plan, timing: {} })
  const tick = workspace({ plan, seconds: 30, timing: { read: 30 } })
  const edited = workspace({ plan, step: 1, seconds: 20, timing: { read: 20 }, draft: 'answer' })
  const expected = workspace({ plan, step: 1, seconds: 30, timing: { read: 30 }, draft: 'answer' })
  assert.deepEqual(reconcileClocks(base, tick, edited), expected)
  assert.deepEqual(reconcileClocks(base, edited, tick), expected)
})

test('a lost acknowledgement, replacement or completion needs no replay of the old clock', () => {
  const base = workspace()
  const tick = workspace({ seconds: 30 })
  const finished = workspace()
  delete finished.books[0].place
  finished.books[0].studied = 40
  for (const remote of [
    workspace({ seconds: 30 }),
    workspace({ seconds: 43 }),
    workspace({ id: 'new' }),
    finished,
  ])
    assert.equal(reconcileClocks(base, tick, remote), remote)
})

test('an interruption keeps its time against a late checkpoint and survives a lost response', () => {
  const base = workspace()
  const interrupted = workspace({ seconds: 13, paused: true })
  assert.equal(reconcileClocks(base, workspace({ seconds: 30 }), interrupted), interrupted)
  assert.deepEqual(reconcileClocks(base, interrupted, workspace({ seconds: 5 })), interrupted)
  const saved = workspace({ seconds: 13, paused: true })
  assert.equal(reconcileClocks(base, interrupted, saved), saved)
})

test('finishing saves the duration once, next to completions that came before', () => {
  const [open] = workspace({ seconds: 13 }).books
  const done = { id: 'lesson', title: 'Part', day: '2026-12-23', seconds: 20 }
  const first = { ...open, ...finishPatch(open, 'place', done) }
  assert.equal(first.place, undefined)
  assert.equal(first.studied, 20)
  assert.deepEqual(first.completions, [{ ...done, kind: 'study' }])
  // A second click, a resumed copy or another lesson cannot add to it.
  assert.equal(finishPatch(first, 'place', { ...done, seconds: 90 }), undefined)
  assert.equal(finishPatch({ ...first, place: { ...open.place!, id: 'next' } }, 'place', done), undefined)

  const next = { ...first, place: { ...open.place!, id: 'next', kind: 'review' as const } }
  const second = finishPatch(next, 'place', { id: 'next', day: '2026-12-24', seconds: 5 })
  assert.equal(second?.studied, 25)
  assert.deepEqual(
    second?.completions?.map((c) => [c.id, c.kind, c.seconds]),
    [
      ['lesson', 'study', 20],
      ['next', 'review', 5],
    ],
  )
})

test('a completion whose response was lost is not repeated, and one from another device wins', () => {
  const base = workspace()
  const finish = (seconds: number): Workspace => {
    const [book] = base.books
    const patch = finishPatch(book, 'place', { id: 'lesson', day: '2026-12-23', seconds })
    return { ...base, books: [{ ...book, ...patch }] }
  }
  const saved: Workspace = JSON.parse(JSON.stringify(finish(20)))
  // SQLite's progress patch can reorder these fields.
  const { completions, ...rest } = saved.books[0]
  saved.books[0] = { completions, ...rest }
  assert.equal(reconcileClocks(base, finish(20), saved), saved)
  assert.equal(reconcileClocks(base, finish(45), saved), undefined)
  assert.equal(reconcileClocks(base, workspace({ seconds: 45 }), saved), saved)
})

test('a standalone targeted review preserves its classification after completion', () => {
  const [book] = workspace().books
  book.session = { id: 'target', activities: [{ kind: 'review' }] } as NonNullable<typeof book.session>
  const finish = finishPatch(book, 'session', { id: 'target', day: '2026-03-30', seconds: 250 })
  assert.equal(finish?.completions?.[0].reviewOnly, true)
})
