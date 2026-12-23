import { test } from 'node:test'
import assert from 'node:assert/strict'
import { positionDependent, shuffleOptions } from '../lib/choices'
import { exerciseBody } from '../lib/path-schema'

const options = [
  { text: 'Read only', correct: true, why: 'Enough to view.' },
  { text: 'Edit', correct: false, why: 'Can change the file.' },
  { text: 'Delete', correct: false, why: 'Can remove the file.' },
]
test('all six Fisher–Yates outcomes keep complete records and may preserve the original order', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++) {
      const draws = [i / 3, j / 2]
      const shuffled = shuffleOptions(options, () => draws.shift()!)
      shuffled.forEach((option) => assert.ok(options.includes(option)))
      seen.add(shuffled.map((option) => options.indexOf(option)).join(''))
    }
  assert.equal(seen.size, 6)
  assert.ok(seen.has('012'))
  assert.deepEqual(
    options.map((option) => option.text),
    ['Read only', 'Edit', 'Delete'],
  )
})

test('reject position clues in instructions, options, explanations and hints before shuffling', () => {
  for (const clue of [
    'Both A and C',
    'Both (A) and (C)',
    'B is correct',
    'La risposta è C',
    'All of the above',
    'Options A and B',
    'la seconda risposta',
    'B. Test',
    'Nessuna delle precedenti',
    'Tutte le opzioni precedenti',
    'Option 2',
  ])
    assert.ok(positionDependent(clue), clue)
  const item = {
    type: 'choice',
    question: 'Minimum access?',
    hint: 'Think of the task.',
    explanation: 'View only.',
    options,
  }
  assert.equal(exerciseBody.safeParse(item).success, true)
  for (const key of ['question', 'hint', 'explanation', 'context'])
    assert.equal(exerciseBody.safeParse({ ...item, [key]: 'Both A and C' }).success, false)
  for (const key of ['text', 'why'])
    assert.equal(
      exerciseBody.safeParse({
        ...item,
        options: [...options.slice(0, 2), { ...options[2], [key]: 'A e B' }],
      }).success,
      false,
    )
})
