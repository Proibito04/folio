import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approve, dueObjectives, openGaps, type Contents, type PathPart, type StudyPath } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { statusFor } from '../lib/planner'
import { scopeState } from '../lib/scope-schema'
import {
  changeScope,
  applyPriorities,
  changeTopic,
  suggestedLevel,
  compatible,
  compatibleAttempt,
  effectiveScope,
  missingObjectives,
  optionalBlocks,
  previewScope,
  reportError,
  requiresApplication,
  scopedContents,
  scopeSignature,
  standardScope,
  suggestDepth,
  suggestedDetail,
  undoScope,
  type Scope,
} from '../lib/scope'
import type { Attempt, Course } from '../lib/types'

const refs = [{ sourceId: 'slides', page: 1 }]
const iso = { id: 'iso', title: 'ISO 27001', description: 'Capire lo scopo degli ISMS.', apply: true, refs }
const other = {
  id: 'other',
  title: 'Minacce e vulnerabilità',
  description: 'Distinguere due scenari.',
  apply: true,
  refs,
}
const part: PathPart = { id: 'a', title: 'Sicurezza', objectives: [iso, other] }
const path: StudyPath = {
  modules: [{ id: 'm', title: 'Modulo', parts: [part], goal: 'Sicurezza' }],
  models: {},
  efforts: {},
  lang: 'it',
  covered: [],
  skipped: [],
  exam: '',
}
const course: Course = {
  objectives: part.objectives.map((o) => ({
    ...o,
    guided: true,
    chapter: 'm',
    minutes: 10,
    bothSkills: o.apply,
    prerequisites: [],
  })),
  name: 'Sicurezza',
  format: '',
  minutes: 50,
  examDate: '2027-01-08',
  attempts: [],
  sources: [
    {
      id: 'slides',
      kind: 'notes',
      name: 'Slides',
      fingerprint: 'f',
      questions: [],
      pages: [{ number: 1, text: 'Scopo e applicazione.' }],
    },
  ],
}
const base = {
  objectiveId: iso.id,
  focus: 'Spiegare lo scopo.',
  difficulty: 1,
  refs,
  skill: 'explain' as const,
  question: 'Why would an organisation use an information security management system?',
  hint: 'Consider the system.',
  explanation: 'To review risks.',
}
const choice: Exercise = {
  ...base,
  id: 'c',
  type: 'choice',
  seconds: 60,
  options: ['To review risks', 'To sell products', 'To remove duties'].map((text, i) => ({
    text,
    correct: !i,
    why: 'A process for assessing controls.',
  })),
}
const matching: Exercise = {
  ...base,
  id: 'iso-match',
  type: 'match',
  question: 'Abbina il riferimento al suo scopo.',
  pairs: [
    { left: 'ISO 27001', right: 'ISMS' },
    { left: 'ISO 27002', right: 'Controlli' },
    { left: 'ISO 27005', right: 'Rischi' },
  ],
}
const scenario: Exercise = {
  ...base,
  id: 's',
  type: 'case',
  skill: 'apply',
  question: 'What would an ISMS add?',
  context: 'A company follows ISO 27001 but does not review risks.',
  model: 'Assess risk regularly.',
  modelEn: 'Assess risk regularly.',
  questionEn: 'What would an ISMS add?',
  criteria: ['Regular assessment.'],
}
const reserve: Exercise = { ...choice, id: 'future', purpose: 'reserve' }
const sibling: Exercise = { ...scenario, id: 'sibling', objectiveId: other.id }
const contents: Contents = {
  a: {
    lesson: {
      blocks: [
        { type: 'text', text: 'Purpose and example.', objectiveId: iso.id },
        { type: 'check', slot: matching },
        { type: 'text', text: 'ISO 27001', objectiveId: iso.id },
        { type: 'text', text: 'Apply this.', objectiveId: other.id },
      ],
      summary: [],
      practice: [matching, choice, scenario, sibling],
    },
    images: 0,
    exercises: [matching, choice, { ...choice, id: 'extra' }, scenario, reserve, sibling],
  },
}
const concept: Scope = { ...standardScope, depth: 'concept' }
const limited: Scope = { ...standardScope, excluded: ['codes'] }
const outcome = (e: Exercise, day: string, result: Attempt['result'] = 'correct'): Attempt => ({
  id: day + e.id,
  exerciseId: e.id,
  sessionId: day,
  objectiveId: e.objectiveId,
  day,
  result,
  skill: e.skill,
  question: e.question,
  answer: '',
  feedback: '',
  assisted: false,
  seconds: 10,
})

test('part defaults preserve explicit depth across outline approval. Undo restores one preference with a new revision', () => {
  let next = changeScope(course, {}, iso, concept)
  next = changeScope(next, {}, part, { ...standardScope, depth: 'advanced' })
  next = approve(next, path)
  assert.equal(effectiveScope(next, iso.id).depth, 'concept')
  assert.equal(effectiveScope(next, other.id).depth, 'advanced')
  assert.equal(requiresApplication(next, iso.id), false)
  assert.equal(requiresApplication(next, other.id), true)
  const saved = scopeState.parse(JSON.parse(JSON.stringify(next.scopes)))
  const restored = undoScope({ ...next, scopes: saved })
  assert.equal(effectiveScope(restored, iso.id).depth, 'concept')
  assert.equal(effectiveScope(restored, other.id).depth, 'exam')
  assert.ok(effectiveScope(restored, other.id).revision > effectiveScope(next, other.id).revision)
  assert.equal(scopeState.safeParse({ ...saved, version: -1 }).success, false)
  assert.equal(effectiveScope(course, iso.id).depth, 'exam')
})

test('remove number recall from direct, indirect, key, wrong answer, feedback, rubric and reserve. Context remains available', () => {
  const next = changeScope(course, contents, iso, limited, matching.id)
  assert.equal(suggestedDetail(matching), 'codes')
  assert.deepEqual(previewScope(iso.title, limited), [
    'Devi saper spiegare a cosa serve un ISMS',
    'Puoi consultare i numeri delle norme senza impararli a memoria',
  ])
  const indirect: Exercise[] = [
    matching,
    { ...choice, details: ['codes'] },
    { ...reserve, knowledge: 'Recall standard numbers to eliminate alternatives.' },
    { ...choice, question: 'Which numbered standard covers network security design?' },
    {
      ...choice,
      quick: true,
      options: [...choice.options, { text: 'ISO/IEC 27001', correct: false, why: 'Wrong.' }],
    },
    { ...scenario, type: 'error', context: 'ISO 27002 defines the requirements.' },
    { ...scenario, criteria: ['Requires ISO 27001.'] },
    { ...scenario, explanation: 'Correct code is ISO 27001.' },
    {
      ...choice,
      type: 'cloze',
      text: 'ISO ___ defines the requirements.',
      gaps: [{ answer: '27001', accept: [] }],
    },
  ]
  for (const e of indirect) assert.equal(compatible(next, e), false, JSON.stringify(e))
  assert.equal(compatible(next, scenario), true)
  assert.equal(compatible(next, choice), true)
  assert.equal(compatible(next, sibling), true)
  assert.equal(
    compatible(next, {
      ...choice,
      type: 'cloze',
      text: 'Assess ___ regularly.',
      gaps: [{ answer: 'risk', accept: [] }],
    }),
    true,
  )
  assert.equal(compatible(course, { ...matching, knowledge: 'Recall ISO codes.', details: ['codes'] }), false)
  assert.equal(compatible(undoScope(next), matching), true)
  assert.deepEqual([...optionalBlocks(next, part, contents.a)], [2])
  assert.equal(scopedContents(next, contents).a.lesson.blocks.length, 4)
})

test('a protocol number labelled as a code stays available unless codes are excluded', () => {
  const gre: Exercise = {
    ...choice,
    question: 'Which payload does this packet carry?',
    knowledge: 'Recognise GRE from IP protocol number 47.',
    details: ['codes', 'versions'],
  }
  assert.equal(compatible(course, gre), true)
  assert.equal(compatible(changeScope(course, contents, iso, limited), gre), false)
  assert.equal(compatible(course, { ...gre, knowledge: 'Recall which standard is ISO 27001.' }), false)
  // Tunnel and session identifiers are header fields, not numbers of standards.
  const l2tp = { ...gre, question: 'Which identifier pair belongs in this message?', details: [] }
  assert.equal(compatible(course, l2tp), true)
  assert.equal(compatible(changeScope(course, contents, iso, limited), l2tp), true)
  assert.equal(compatible(course, { ...l2tp, question: 'Which standard identifier applies?' }), false)
})

test('one question per conceptual objective, no reserve consumed. Missing evidence stays pending even offline', () => {
  const next = changeScope(course, contents, iso, concept)
  const active = scopedContents(next, contents).a
  assert.deepEqual(
    active.exercises.map((e) => e.id),
    ['c', 'future', 'sibling'],
  )
  assert.deepEqual(
    active.lesson.practice.map((e) => e.id),
    ['c', 'sibling'],
  )
  assert.equal(compatible(next, { ...sibling, purpose: 'joint', linkedObjectiveId: iso.id }), false)
  assert.deepEqual(missingObjectives(next, part, contents), [])
  const none = { a: { ...contents.a, exercises: [matching, reserve, sibling] } }
  assert.deepEqual(missingObjectives(next, part, none), [iso])
  assert.equal(statusFor(next, iso.id, '2026-12-30').confirmed, false)
  const reported = reportError(next, choice, 'Factual error.')
  assert.equal(compatible(reported, choice), false)
  assert.equal(compatible(undoScope(reported), choice), true)
  assert.doesNotMatch(JSON.stringify(effectiveScope(reported, iso.id)), /Factual/)
})

test('excluded successes and mistakes cannot prove or delay concept confirmation. History and original application requirement survive', () => {
  const today = '2026-12-30'
  const original = {
    ...course,
    attempts: [outcome(matching, '2026-12-21'), outcome(matching, '2026-12-22', 'incorrect')],
  }
  const next = changeScope(original, contents, iso, concept)
  assert.deepEqual(openGaps(next, today), [])
  assert.deepEqual(dueObjectives(next, today), [])
  assert.equal(statusFor(next, iso.id, today).attempted, false)
  const tested = {
    ...next,
    attempts: [...next.attempts, outcome(choice, '2026-12-23'), outcome(reserve, '2026-12-24')],
  }
  assert.equal(statusFor(tested, iso.id, today).confirmed, true)
  const undo = undoScope(tested)
  assert.equal(undo.attempts.length, 4)
  assert.equal(statusFor(undo, iso.id, today).confirmed, false)
  assert.ok(compatibleAttempt(undo, original.attempts[1]))
})

test('only positive, attributed evidence from approved sources can suggest a level. Withheld copies and overrides are excluded', () => {
  const exam = {
    ...course.sources[0],
    id: 'exam',
    kind: 'exam' as const,
    name: 'Esame',
    fingerprint: 'examHash',
    questions: [
      { topic: 'ISMS', text: 'Discuss a multi-step case', task: 'Apply', page: 1, objectiveIds: [iso.id] },
    ],
  }
  const active = { ...course, sources: [...course.sources, exam] }
  assert.equal(suggestDepth(active, iso)?.depth, 'advanced')
  assert.deepEqual(suggestDepth(active, iso)?.ref, { sourceId: 'exam', page: 1 })
  assert.equal(suggestDepth(active, other), undefined)
  assert.equal(suggestDepth(changeScope(active, {}, iso, concept), iso), undefined)
  assert.equal(
    suggestDepth({ ...active, sources: [exam, { ...exam, id: 'mock', heldOut: true }] }, iso),
    undefined,
  )
})

test('raising depth or adding a required outcome reopens gaps and accepts only aligned evidence. Undo restores the original denominator', () => {
  const mastered = { ...course, attempts: [outcome(choice, '2026-03-20'), outcome(scenario, '2026-03-21')] }
  const today = '2026-03-25'
  assert.equal(statusFor(mastered, iso.id, today).confirmed, true)
  const advanced = changeScope(mastered, contents, iso, { ...standardScope, depth: 'advanced' })
  assert.equal(statusFor(advanced, iso.id, today).attempted, false)
  assert.deepEqual(missingObjectives(advanced, part, contents), [iso])
  const required = 'Spiegare lo scopo di ISO 27001'
  const extra = changeScope(mastered, contents, iso, { ...limited, required })
  assert.equal(statusFor(extra, iso.id, today).attempted, false)
  assert.equal(compatible(extra, scenario), false)
  const replacement: Exercise = {
    ...choice,
    id: 'replacement',
    purpose: 'core',
    skill: 'apply',
    focus: required,
    depth: 'exam',
    knowledge: required,
    context: 'ISO 27001 sets out requirements. What would an ISMS add?',
    replacementFor: scopeSignature(extra, iso.id),
  }
  const added = { a: { ...contents.a, exercises: [...contents.a.exercises, replacement] } }
  assert.deepEqual(missingObjectives(extra, part, added), [])
  assert.equal(compatible(extra, { ...scenario, focus: required, criteria: [required] }), true)
  const evidence = { ...outcome(replacement, today), requiredOutcome: required }
  assert.equal(compatibleAttempt(extra, evidence), true)
  assert.equal(compatibleAttempt(advanced, evidence), false)
  assert.equal(compatibleAttempt(advanced, { ...evidence, depth: 'advanced' }), true)
  const original = undoScope(extra)
  assert.equal(statusFor(original, iso.id, today).confirmed, true)
  assert.deepEqual(scopedContents(original, added).a.exercises, contents.a.exercises)
  const error = reportError(original, choice, 'Factual error.')
  assert.ok(scopeState.safeParse(error.scopes).success)
  assert.notEqual(scopeSignature(error, iso.id), scopeSignature(original, iso.id))
})

test('raising a concept-only goal to exam requires new evidence even for explanation-only objectives', () => {
  const goal = { ...iso, apply: false }
  const original = {
    ...course,
    objectives: [{ ...course.objectives[0], bothSkills: false }],
    attempts: ['2026-03-20', '2026-03-21'].map((day) => ({
      ...outcome(choice, day),
      depth: 'concept' as const,
    })),
  }
  const simple = { ...choice, depth: 'concept' as const }
  const pool = { a: { ...contents.a, exercises: [simple] } }
  const conceptOnly = changeScope(original, pool, goal, concept)
  const exam = changeScope(conceptOnly, pool, goal, standardScope)
  const today = '2026-03-25'
  assert.equal(statusFor(conceptOnly, goal.id, today).confirmed, true)
  assert.equal(statusFor(exam, goal.id, today).attempted, false)
  assert.deepEqual(scopedContents(exam, pool).a.exercises, [])
  assert.deepEqual(missingObjectives(exam, { ...part, objectives: [goal] }, pool), [goal])
  assert.equal(compatible(exam, { ...simple, purpose: 'reserve' }), false)
  assert.equal(compatibleAttempt(exam, { ...original.attempts[0], exerciseId: 'other' }), false)
  assert.equal(compatible(undoScope(conceptOnly), simple), false)
  assert.equal(compatibleAttempt(undoScope(conceptOnly), original.attempts[0]), false)
  assert.equal(compatible(exam, { ...choice, id: 'legacy' }), true)
  assert.equal(compatibleAttempt(exam, outcome({ ...choice, id: 'legacy' }, today)), true)
  assert.equal(statusFor(undoScope(exam), goal.id, today).confirmed, true)
  assert.equal(exam.attempts.length, 2)
})

test('one approval updates only requested depths, retains other constraints, and undoes scores with them', () => {
  const initial = changeScope(course, contents, iso, {
    ...limited,
    required: 'Spiegare il ruolo dei controlli',
  })
  const before = structuredClone(initial)
  const next = applyPriorities(initial, contents, [
    { topic: iso, score: 9, depth: 'advanced' },
    { topic: other, score: 6, depth: 'concept' },
  ])
  assert.deepEqual(initial, before)
  assert.deepEqual(next.scopes?.importance, { iso: 9, other: 6 })
  assert.deepEqual(effectiveScope(next, iso.id), {
    depth: 'advanced',
    excluded: ['codes'],
    required: 'Spiegare il ruolo dei controlli',
    revision: 2,
  })
  assert.equal(effectiveScope(next, other.id).depth, 'concept')
  assert.deepEqual(next.scopes?.undo?.ids, ['iso', 'other'])
  assert.ok(next.scopes?.objectives.iso.retired.includes(choice.id))
  const saved = scopeState.parse(JSON.parse(JSON.stringify(next.scopes)))
  const approved = approve({ ...next, scopes: saved }, path)
  assert.deepEqual(approved.scopes?.importance, { iso: 9, other: 6 })
  const restored = undoScope(approved)
  assert.equal(restored.scopes?.importance, undefined)
  assert.deepEqual(restored.scopes?.objectives, initial.scopes?.objectives)
  assert.deepEqual(restored.scopes?.revisions, { iso: 3, other: 2 })
  assert.equal(effectiveScope(restored, other.id).depth, 'exam')
})

test('scores are optional, editable and separate from inherited scope and model inputs', () => {
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => suggestedLevel(i + 1)),
    [
      'concept',
      'concept',
      'concept',
      'concept',
      'concept',
      'concept',
      'exam',
      'exam',
      'advanced',
      'advanced',
    ],
  )
  const onlyScore = applyPriorities(course, contents, [{ topic: iso, score: 7, depth: 'exam' }])
  assert.deepEqual(onlyScore.scopes?.objectives, {})
  assert.deepEqual(effectiveScope(onlyScore, iso.id), effectiveScope(course, iso.id))
  assert.deepEqual(onlyScore.scopes?.revisions, {})
  assert.equal(applyPriorities(onlyScore, contents, [{ topic: iso, score: 7, depth: 'exam' }]), onlyScore)
  const adjusted = changeScope(onlyScore, contents, part, concept)
  assert.equal(adjusted.scopes?.importance?.iso, 7)
  const manual = changeTopic(adjusted, contents, { topic: iso, score: 8 })
  assert.deepEqual(effectiveScope(manual, iso.id), effectiveScope(adjusted, iso.id))
  assert.deepEqual(manual.scopes?.importance, { iso: 8 })
  const cleared = changeTopic(manual, contents, { topic: iso, score: null })
  assert.deepEqual(cleared.scopes?.importance, {})
  assert.deepEqual(undoScope(cleared).scopes?.importance, { iso: 8 })
  for (const score of [0, 11, -1, 1.1, '9', null]) {
    assert.equal(scopeState.safeParse({ ...manual.scopes, importance: { iso: score } }).success, false)
  }
})
