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
test('compulsory break and deadline use elapsed time including hidden tabs; a saved exit can start a new block', () => {
  const start = 200000
  const ready = startPlace(place, contents(), course, 90, false, start)
  const tick = (minute: number) => boundary(JSON.parse(JSON.stringify(ready)), start + minute * 60000)
  assert.equal(tick(39).pause, false)
  assert.equal(tick(40).pause, true)
  assert.equal(tick(49).canResume, false)
  assert.equal(tick(50).canResume, true)
  assert.equal(tick(90).expired, true)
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
