import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boundary, buildPlan, estimatePlan, pendingRecaps, resumeBlock, startPlace } from '../lib/session'
import { verdict, type Contents } from '../lib/path'
import type { Course, Notebook, Place } from '../lib/types'
import type { ReasonedExercise } from '../lib/path-schema'

function contents(concepts = false): Contents {
  return Object.fromEntries(
    ['a', 'b'].map((part) => {
      const slot = (id: string, seconds: number, purpose: string, type = 'choice') => ({
        id: id + part,
        objectiveId: part,
        seconds,
        purpose,
        required: purpose !== 'reserve' && purpose !== 'consolidation',
        quick: purpose === 'inline',
        type,
        depth: concepts ? 'concept' : 'exam',
      })
      return [
        part,
        {
          exercises: concepts
            ? [slot('first', 60, 'core'), slot('reserve', 60, 'reserve')]
            : [
                slot('check', 90, 'inline'),
                slot('two', 90, 'core'),
                slot('three', 150, 'core', 'cloze'),
                slot('case', 210, 'core', part === 'a' ? 'choiceJustify' : 'choice'),
                slot('local', 360, 'recap', 'case'),
                part === 'a' ? slot('end', 180, 'consolidation') : slot('both', 180, 'joint', 'case'),
                slot('reserve', 60, 'reserve'),
              ],
        },
      ]
    }),
  ) as unknown as Contents
}
const place: Place = { id: 'p', parts: ['a', 'b'], step: 0, kind: 'study', seconds: 0, exercises: [] }
const course = { attempts: [] } as unknown as Course
test('same nine minute core in each mode, one recap, one justification and no reserve', () => {
  const full = buildPlan(['a', 'b'], 90, contents(), [])
  const single = buildPlan(['a'], 50, contents(), [])
  assert.deepEqual([estimatePlan(single), estimatePlan(full)], [50, 90])
  assert.deepEqual(
    full.filter((s) => s.phase === 'read').map((s) => s.seconds),
    [1680, 1680],
  )
  assert.equal(single[0].seconds, 2100)
  assert.deepEqual(full.slice(1, 5), single.slice(1, 5))
  assert.deepEqual(
    full.slice(5, 8).map((s) => s.phase),
    ['practice', 'break', 'read'],
  )
  assert.equal(full.at(-1)?.id, 'bothb')
  assert.equal(single.at(-1)?.id, 'locala')
  assert.equal(full.filter((s) => s.phase === 'recap').length, 1)
  assert.equal(
    full.some((s) => s.id.startsWith('reserve')),
    false,
  )
  const both = contents()
  both.b = contents(true).b
  assert.equal(buildPlan(['a', 'b'], 90, both, []).at(-1)?.id, 'locala')
  const overview = buildPlan(['a'], 50, contents(true), [])
  assert.equal(overview.at(-1)?.phase, 'oral')
  assert.ok(estimatePlan(overview) < 50)
})
test('part B can start at any point in the optional break, but the module deadline is fixed', () => {
  const start = 200000
  const ready = startPlace(place, contents(), course, 90, false, start)
  const tick = (minute: number) => boundary(JSON.parse(JSON.stringify(ready)), start + minute * 60000)
  assert.equal(tick(39).pause, false)
  assert.equal(tick(40).pause, true)
  assert.equal(tick(40).canResume, true)
  assert.equal(tick(49).canResume, true)
  assert.equal(tick(50).canResume, true)
  assert.equal(tick(90).expired, true)
  assert.equal(tick(90).canResume, false)
  const inB = { ...ready, step: tick(40).rest + 1 }
  for (const minute of [30, 40, 45, 50]) {
    const state = boundary(inB, start + minute * 60000)
    assert.equal(state.pause, false)
    assert.equal(state.expired, false)
  }
  assert.equal(boundary(inB, ready.deadline!).expired, true)
  const later = resumeBlock(
    { ...ready, step: 6, draft: 'test', paused: true, exitedAt: start + 60 * 60000 },
    start + 100 * 60000,
  )
  assert.equal(later.deadline, start + 140 * 60000)
  assert.equal(later.draft, 'test')
  const recap = ready.plan!.at(-1)!
  const book = { runs: [{ steps: [recap], missed: [recap.id] }], course } as unknown as Notebook
  assert.deepEqual(pendingRecaps(book, contents()), [recap])
})
test('early breaks can be skipped after a reload or a saved exit without restoring the wait to minute 50', () => {
  const minute = 60000
  const start = minute
  const ready = startPlace(place, contents(), course, 90, false, start)
  const step = boundary(ready, start).rest
  const early = { ...ready, step }
  const at15 = boundary(early, start + 15 * minute)
  assert.equal(at15.canResume, true)
  assert.equal(at15.breakUntil, start + 25 * minute)
  const restored = JSON.parse(JSON.stringify({ ...early, breakUntil: at15.breakUntil }))
  const at20 = boundary(restored, start + 20 * minute)
  assert.equal(at20.breakUntil, at15.breakUntil)
  assert.equal(at20.canResume, true)
  assert.equal(restored.deadline, ready.deadline)
  for (const when of [22, 30]) {
    const now = start + when * minute
    const resumed = resumeBlock({ ...restored, paused: true, exitedAt: start + 20 * minute }, now)
    assert.equal(resumed.breakUntil, at15.breakUntil)
    assert.equal(resumed.deadline, Math.max(at15.breakUntil!, now) + 40 * minute)
    assert.equal(boundary(resumed, now).canResume, true)
  }
})
test('justification is never correct on a wrong selection or incomplete reason', () => {
  const e = {
    type: 'choiceJustify',
    criteria: ['why'],
    options: [{ correct: true }, { correct: false }],
  } as ReasonedExercise
  const grade = { gradable: true, criteria: [{ id: 'C1', met: 'yes' as const, note: '' }], feedback: 'ok' }
  assert.equal(verdict(e, grade, undefined, 1), 'incorrect')
  assert.equal(verdict(e, grade, undefined, 0), 'correct')
  assert.equal(verdict(e, { ...grade, criteria: [] }, undefined, 0), 'partial')
  assert.equal(verdict(e, { ...grade, gradable: false }, undefined, 0), 'ungraded')
})

import { closeRun, restoreDrafts } from '../lib/session'

test('after closing B, the new block for A restores its missed selection, hint and written draft', () => {
  const raw = contents()
  const inputs = {
    casea: { draft: 'Accesso temporaneo', hint: true, response: { selected: [2] } },
    twoa: { response: { selected: [1] } },
  }
  const current = { ...startPlace(place, raw, course, 90), step: 6, inputs }
  const attempts = [{ sessionId: place.id, exerciseId: 'twoa', origin: 'practice' }] as Course['attempts']
  const run = closeRun(current, attempts, '2026-03-30', 690, 'finished')
  assert.deepEqual(run.unfinished, { casea: inputs.casea })
  const saved = JSON.parse(JSON.stringify({ course: { ...course, attempts }, runs: [run] })) as Notebook
  const next = restoreDrafts(
    startPlace({ ...place, id: 'more', parts: ['a'] }, raw, saved.course, 50, true),
    saved,
  )
  assert.deepEqual(next.inputs, { casea: inputs.casea })
  assert.equal(
    next.plan!.some((s) => s.id === 'twoa'),
    false,
  )
  assert.ok(next.plan!.some((s) => s.id === 'casea'))
  assert.equal(closeRun(next, attempts, '2026-03-30', 60, 'expired').purpose, 'remaining')
})

test('a missed recap after an earlier success is pending again until submitted', () => {
  const raw = contents()
  const current = startPlace({ ...place, parts: ['a'] }, raw, course, 50)
  const recap = current.plan!.at(-1)!
  const attempts = [{ sessionId: current.id, exerciseId: recap.id, origin: 'recap' }] as Course['attempts']
  const b: Notebook = {
    id: 'course',
    course: { ...course, attempts },
    runs: [
      closeRun(current, attempts, '2026-03-29', 45, 'finished'),
      closeRun({ ...current, id: 'redo' }, attempts, '2026-03-30', 55, 'finished'),
    ],
  }
  assert.deepEqual(pendingRecaps(b, raw), [recap])
  b.runs!.push(
    closeRun(
      { ...current, id: 'catchup', plan: [recap] },
      [{ ...attempts[0], sessionId: 'catchup' }],
      '2026-03-30',
      33,
      'finished',
    ),
  )
  assert.deepEqual(pendingRecaps(b, raw), [])
})
