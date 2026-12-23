import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkpointPlace, closeRun, startPlace, visibleSteps } from '../lib/session'
import type { Course, Place, Attempt } from '../lib/types'
import { partProgress, type Contents } from '../lib/path'

const course = { attempts: [] } as unknown as Course
const contents = { p: { exercises: [{ id: 'q', objectiveId: 'o', type: 'choice' }] } } as unknown as Contents
const empty: Place = { id: 'a', kind: 'study', parts: ['p'], step: 0, seconds: 0, exercises: [] }
test('saved plans do not shift on resume and running time belongs to exactly one step', () => {
  let place = startPlace(empty, contents, course, 50, false, 1000)
  place = checkpointPlace(place, 12)
  place = checkpointPlace({ ...place, step: 1, draft: 'test' }, 19)
  const restored = startPlace(JSON.parse(JSON.stringify(place)), {}, course, 50)
  assert.equal(visibleSteps(restored.plan!)[restored.step].exerciseId, 'q')
  assert.equal(restored.draft, 'test')
  assert.deepEqual(restored.timing, { 'read:p': 12, q: 7 })
  assert.deepEqual(closeRun(place, [], '2026-12-23', 20, 'interrupted', 42000), {
    id: 'a',
    kind: 'study',
    day: '2026-12-23',
    status: 'interrupted',
    seconds: 20,
    elapsed: 41,
    planned: 3000,
    steps: place.plan,
    timing: { 'read:p': 12, q: 8 },
    missed: ['q'],
  })
})
test('only study submissions close requirements, including wrong or ungradable work', () => {
  for (const origin of ['review', 'quick', 'recap', 'practice', undefined] as const) {
    const attempts = [{ exerciseId: 'q', origin, result: 'ungraded' } as Attempt]
    assert.equal(
      partProgress('p', contents, { ...course, attempts }).complete,
      origin === 'practice' || !origin,
    )
  }
})
