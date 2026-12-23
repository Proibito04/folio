import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewChoiceDisplay } from '../lib/choices'
import type { Place, PlanStep } from '../lib/types'

const item = { id: 'exercise', type: 'choice' } as const
const step: PlanStep = { id: 'step', exerciseId: item.id, phase: 'review', required: true, seconds: 60 }
const review: Place = {
  id: 'session',
  kind: 'review',
  parts: [],
  exercises: [item.id],
  plan: [step],
  step: 0,
  seconds: 0,
  optionsPilot: true,
}

test('the recall prompt is stable per session and item, on a small fraction of review choices', () => {
  const groups = new Set<string>()
  let count = 0
  for (let i = 0; i < 1000; i++) {
    const place = { ...review, id: 'session-' + i }
    const display = reviewChoiceDisplay(place, item)
    assert.ok(display)
    groups.add(display)
    if (display === 'recall-first') count++
    const resumed = { ...structuredClone(place), seconds: 10, step: 1, plan: [step, step] }
    assert.equal(reviewChoiceDisplay(resumed, item), display)
  }
  assert.deepEqual(groups, new Set(['recall-first', 'immediate']))
  assert.ok(count > 150 && count < 250, 'unexpected fraction ' + count / 1000)
  const ids = Array.from({ length: 100 }, (_, i) => 'q' + i)
  assert.equal(
    new Set(
      ids.map((id) =>
        reviewChoiceDisplay({ ...review, plan: [{ ...step, exerciseId: id }] }, { ...item, id }),
      ),
    ).size,
    2,
  )
})

test('legacy, study, inline, quick, written and unrelated steps never join the experiment', () => {
  const excluded: Partial<Place>[] = [
    { optionsPilot: undefined },
    { plan: undefined },
    { kind: 'study' },
    { quick: true },
    { verification: { day: '2026-03-01', latestId: 'old', due: '2026-03-01', objectiveId: 'a' } },
    { plan: [{ ...step, phase: 'quick' }] },
    { plan: [{ ...step, exerciseId: 'other' }] },
  ]
  for (const change of excluded) assert.equal(reviewChoiceDisplay({ ...review, ...change }, item), undefined)
  assert.equal(reviewChoiceDisplay(review, { ...item, quick: true }), undefined)
  for (const type of ['open', 'choiceJustify', 'cloze', 'case'] as const)
    assert.equal(reviewChoiceDisplay(review, { ...item, type }), undefined)
})
