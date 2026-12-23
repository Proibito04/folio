import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  positionDependent,
  shuffleOptions,
  choiceItems,
  choiceQuestion,
  choiceSelections,
  selectedText,
  quickView,
} from '../lib/choices'
import { answerText, autoGrade, partProgress } from '../lib/path'
import type { Course, Attempt } from '../lib/types'
import { changeScope, compatible, standardScope } from '../lib/scope'
import { buildPlan, itemIdentity } from '../lib/session'
import { exerciseBody, type Exercise } from '../lib/path-schema'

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

const group: Extract<Exercise, { type: 'choice' }> = {
  id: 'block',
  objectiveId: 'o',
  skill: 'explain',
  difficulty: 2,
  required: true,
  question: 'A document?',
  purpose: 'core',
  type: 'choice',
  options,
  seconds: 90,
  hint: 'What is needed?',
  refs: [],
  focus: 'Access',
  explanation: 'Minimum rights.',
  choiceCount: 3,
  followUps: [
    {
      stage: 'compare',
      question: 'Which permissions?',
      options: options.map((o, i) => ({ ...o, text: 'Permission ' + i, correct: i !== 2 })),
    },
    {
      stage: 'apply',
      question: 'A second user?',
      options: options.map((o, i) => ({ ...o, text: 'Access ' + i, correct: i === 2 })),
    },
  ],
}

test('one multi-select set produces one result, one plan step, one progress credit and ordered feedback', () => {
  const full = { selected: [0], moreSelected: [[0, 1], [2]] }
  assert.deepEqual(autoGrade(group, full), { result: 'correct', right: [true, true, true] })
  assert.deepEqual(autoGrade(group, { ...full, moreSelected: [[1], [2]] }), {
    result: 'partial',
    right: [true, false, true],
  })
  assert.equal(autoGrade(group, { selected: [2], moreSelected: [[2], [1]] }).result, 'incorrect')
  for (const moreSelected of [
    [],
    [[0, 1]],
    [
      [0, 1],
      [2, 4],
    ],
    [[0, 0, 1], [2]],
  ])
    assert.notEqual(autoGrade(group, { selected: [0], moreSelected }).result, 'correct')
  assert.deepEqual(choiceSelections({ moreSelected: [[], [2]] }, 3), [[], [], [2]])
  assert.equal(answerText(group, full, ''), '1. Read only\n2. Permission 0 · Permission 1\n3. Access 2')
  assert.ok(choiceQuestion(group).includes('3. A second user?'))
  assert.match(selectedText(group, full, 'why'), /3. Can remove the file./)
  const contents = { p: { exercises: [group], images: 0, lesson: { blocks: [], practice: [], summary: [] } } }
  const attempts = [
    { exerciseId: group.id, objectiveId: 'o', origin: 'practice', result: 'partial' },
  ] as Attempt[]
  assert.deepEqual(
    buildPlan(['p'], 50, contents, []).map((s) => s.id),
    ['read:p', 'block'],
  )
  assert.deepEqual(partProgress('p', contents, { attempts } as Course), { done: 1, total: 1, complete: true })
  const quick = quickView({ ...group, purpose: 'reserve' })
  assert.equal(autoGrade(quick, { selected: [0] }).result, 'correct')
  assert.equal(quick.id, group.id)
  assert.equal(choiceItems(group).length, 3)
})

test('every question respects exclusions, choice invariants and order-independent identity', () => {
  const limited = changeScope(
    { objectives: [], sources: [], attempts: [] } as unknown as Course,
    {},
    { id: 'o', refs: [], title: 'ISMS' },
    { ...standardScope, excluded: ['codes'] },
  )
  assert.equal(compatible(limited, group), true)
  const hidden = structuredClone(group)
  hidden.followUps![1].options[0].why = 'Memorizza ISO 27001.'
  assert.equal(compatible(limited, hidden), false)
  const bad = structuredClone(group)
  bad.followUps![0].options[1].why = 'Both A and C'
  assert.equal(exerciseBody.safeParse(bad).success, false)
  const shuffled = structuredClone(group)
  shuffled.followUps!.reverse()
  for (const q of choiceItems(shuffled)) q.options.reverse()
  assert.deepEqual(itemIdentity(group), itemIdentity(shuffled))
  shuffled.followUps![0].question = 'A different scenario?'
  assert.notEqual(itemIdentity(group).fingerprint, itemIdentity(shuffled).fingerprint)
})
