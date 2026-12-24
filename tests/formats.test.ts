import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPlan,
  checkpointPlace,
  closeRun,
  estimatePlan,
  pendingRecaps,
  restoreDrafts,
  resumeBlock,
  startPlace,
} from '../lib/session'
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
test('lesson estimates do not impose a deadline or schedule a break', () => {
  for (const minutes of [50, 90]) {
    const parts = minutes === 50 ? ['a'] : ['a', 'b']
    const ready = startPlace({ ...place, parts }, contents(), course, minutes)
    assert.equal(ready.minutes, minutes)
    assert.equal(ready.deadline, undefined)
    assert.equal(ready.breakAt, undefined)
    assert.equal(ready.breakUntil, undefined)
  }
})

test('resuming a saved lesson counts overtime, excludes time away and ignores a legacy deadline', () => {
  const minute = 60000
  const ready = startPlace(place, contents(), course, 90, false, 0)
  const saved = {
    ...ready,
    deadline: 90 * minute,
    breakAt: 40 * minute,
    breakUntil: 50 * minute,
    step: 1,
    draft: 'test',
    paused: true,
    exitedAt: 100 * minute,
  }
  const resumed = resumeBlock(saved, 120 * minute)
  assert.equal(resumed.deadline, undefined)
  assert.equal(resumed.step, saved.step)
  assert.equal(resumed.draft, saved.draft)
  assert.equal(resumed.paused, false)
  const run = closeRun(resumed, [], '2026-03-30', 105 * 60, 'finished', 125 * minute)
  assert.equal(run.elapsed, 105 * 60)
  assert.equal(run.planned, 90 * 60)
})

test('review estimates only size the plan and an old limit never caps the time or resets the draft', () => {
  const minute = 60000
  const review = startPlace(
    { ...place, kind: 'review', parts: [], exercises: ['twoa'] },
    contents(),
    course,
    5,
    false,
    0,
  )
  assert.equal(review.deadline, undefined)
  const saved = { ...checkpointPlace(review, 420), deadline: 5 * minute, paused: true, draft: 'in progress' }
  const resumed = resumeBlock({ ...saved, exitedAt: 7 * minute }, 20 * minute)
  assert.equal(resumed.deadline, undefined)
  assert.equal(resumed.draft, saved.draft)
  assert.equal(resumed.seconds, saved.seconds)
  const run = closeRun(resumed, [], '2026-03-30', 480, 'finished', 21 * minute)
  assert.equal(run.planned, 300)
  assert.equal(run.elapsed, 480)
  assert.deepEqual(run.timing, { twoa: 480 })
  const paused = resumeBlock(saved, 20 * minute)
  assert.equal(paused.deadline, undefined)
  assert.equal(paused.startedAt, saved.startedAt)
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
  assert.equal(closeRun(next, attempts, '2026-03-30', 60, 'finished').purpose, 'remaining')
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
