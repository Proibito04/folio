import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Contents } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { statusFor } from '../lib/planner'
import { canVerify, planReview, quickPlace, quickUsed, reviewPlace, validQuickSave } from '../lib/review'
import { changeScope, standardScope } from '../lib/scope'
import { itemIdentity, reconcilePlan } from '../lib/session'
import type { Attempt, Course, Place, Skill, Workspace } from '../lib/types'

const today = '2026-03-29'
const yesterday = '2026-03-28'
const topic = (id: string) => ({
  id,
  chapter: 'study',
  title: id,
  minutes: 3,
  prerequisites: [],
  guided: true,
  refs: [],
})
function attempt(id: string, extra: Partial<Attempt> = {}): Attempt {
  return {
    id: 'attempt-' + id,
    day: yesterday,
    objectiveId: id,
    sessionId: 's',
    origin: 'practice',
    exerciseId: 'old-' + id,
    result: 'correct',
    skill: 'explain',
    firstSubmission: true,
    assisted: false,
    question: 'Old ' + id,
    answer: 'right',
    feedback: '',
    seconds: 40,
    ...extra,
  }
}
const course = (...ids: string[]): Course => ({
  objectives: ids.map(topic),
  sources: [],
  attempts: ids.map((id) => attempt(id)),
  name: 'Course',
  format: '',
  examDate: '2026-04-20',
  minutes: 50,
  guided: true,
})
function question(id: string, objectiveId: string, skill: Skill = 'explain'): Exercise {
  return {
    id,
    objectiveId,
    type: 'choice',
    purpose: 'reserve',
    refs: [],
    skill,
    required: false,
    difficulty: 1,
    seconds: 60,
    focus: 'Purpose',
    question: 'Situation ' + id,
    explanation: 'Correct action.',
    hint: 'Think about permissions.',
    options: ['read', 'write', 'list'].map((action, i) => ({
      text: action + ' ' + id,
      correct: !i,
      why: 'Feedback',
    })),
  }
}
const items = (...exercises: Exercise[]): Contents => ({
  p: { images: 0, lesson: { blocks: [], practice: [], summary: [] }, exercises },
})
function check(id: string, extra: Partial<Attempt> = {}) {
  return attempt(id, {
    id: 'quick-' + id,
    origin: 'quick',
    day: today,
    exerciseId: 'check-' + id,
    sessionId: 'verification',
    response: { selected: [0] },
    dueBefore: today,
    ...extra,
  })
}

test('round-robin review reserves time for every topic before a second item and keeps its selection reasons', () => {
  const c = course('low', 'sure', 'partial')
  Object.assign(c.attempts[1], {
    result: 'incorrect',
    skill: 'apply',
    confidence: 3,
    gap: 'Limite di durata',
  })
  Object.assign(c.attempts[2], { result: 'partial' })
  const content = items(
    question('low-1', 'low'),
    question('low-2', 'low'),
    question('sure-1', 'sure'),
    question('sure-2', 'sure', 'apply'),
    question('partial-1', 'partial'),
    question('partial-2', 'partial'),
  )
  const saved = reviewPlace(c, content, today, 5)!
  assert.deepEqual(saved.exercises, ['sure-2', 'partial-1', 'low-1', 'sure-1', 'partial-2'])
  assert.equal(saved.deadline, undefined)
  assert.equal(saved.minutes, 5)
  assert.equal(
    saved.plan!.reduce((sum, s) => sum + s.seconds, 0),
    300,
  )
  assert.match(saved.plan![0].reason!, /Limite di durata/)
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), saved)
  assert.deepEqual(
    planReview(c, content, today, 5, { objectiveId: 'sure', skill: 'apply' }).map((s) => s.id),
    ['sure-2'],
  )
  const concept = changeScope(c, content, topic('partial'), { ...standardScope, depth: 'concept' })
  assert.equal(planReview(concept, content, today, 10).filter((s) => s.objectiveId === 'partial').length, 1)
  const pending = { ...saved, draft: 'Do not replace', inputs: { 'sure-2': { response: { selected: [0] } } } }
  const reconciled = reconcilePlan(concept, pending, content)
  assert.equal(reconciled.draft, pending.draft)
  assert.equal(reconciled.plan![0].id, 'sure-2')
  assert.equal(reconciled.startedAt, pending.startedAt)
})

test('review picks due topics before ordering by difficulty and preserves priority within a level', () => {
  const c = course('urgent', 'first', 'second', 'later')
  Object.assign(c.attempts[0], { result: 'incorrect', confidence: 3, skill: 'apply' })
  const content = items(
    { ...question('case', 'urgent', 'apply'), difficulty: 3 },
    { ...question('one', 'first'), difficulty: 2 },
    { ...question('two', 'second'), difficulty: 2 },
    { ...question('easy', 'later'), difficulty: 1 },
  )
  const plan = planReview(c, content, today, 3)
  assert.deepEqual(
    plan.map((s) => s.id),
    ['one', 'two', 'case'],
  )
  assert.equal(plan.at(-1)?.objectiveId, 'urgent')
  assert.deepEqual(
    planReview(c, content, today, 4).map((s) => s.id),
    ['easy', 'one', 'two', 'case'],
  )
})

test('a later definition cannot clear an application error. No generic, joint, held out or unseen requirement can verify it', () => {
  const c = course('o')
  c.attempts.unshift(
    attempt('o', { id: 'error', exerciseId: 'case', day: '2026-03-25', skill: 'apply', result: 'incorrect' }),
  )
  c.sources = [
    {
      id: 'secret',
      kind: 'exam',
      fingerprint: 'f',
      heldOut: true,
      pages: [{ number: 1, text: 'Private' }],
      questions: [],
      name: 'exam',
    },
  ]
  const apply = question('application', 'o', 'apply')
  const content = items(
    { ...apply, required: true, purpose: 'core' },
    { ...apply, id: 'joint', purpose: 'joint', linkedObjectiveId: 'other' },
    { ...apply, id: 'secret', refs: [{ sourceId: 'secret', page: 1 }] },
    question('definition', 'o'),
  )
  assert.equal(statusFor(c, 'o', today).nextSkill, 'apply')
  assert.equal(canVerify(c, content, today, 'o'), false)
  assert.deepEqual(
    planReview(c, content, today, 10).map((s) => s.id),
    ['definition'],
  )
  content.p.exercises.push({ ...apply, id: 'eligible' })
  assert.deepEqual(quickPlace(c, content, today, 'o')?.exercises, ['eligible'])
})

test('an equivalent answer set or reused stem is not a new problem. The oldest fallback beats the most recent item', () => {
  const c = course('o')
  const prior = question('old-o', 'o')
  const recent = question('recent', 'o')
  Object.assign(c.attempts[0], itemIdentity(prior))
  c.attempts.push(attempt('o', { id: 'recent', exerciseId: 'recent', ...itemIdentity(recent) }))
  if (prior.type !== 'choice') throw Error('Fixture')
  const repeated = {
    ...prior,
    id: 'shuffle',
    options: [...prior.options].reverse(),
    question: 'Different stem',
  }
  const content = items(recent, prior, repeated, { ...prior, id: 'same-stem' }, question('fresh', 'o'))
  assert.deepEqual(quickPlace(c, content, today, 'o')?.exercises, ['fresh'])
  assert.deepEqual(quickPlace(c, items(recent, prior), today, 'o')?.exercises, ['old-o'])
})

test('a clean second day advances three local days. Missed, assisted and retried quick checks keep the original deadline', () => {
  const c = course('o')
  const clean = { ...c, attempts: [...c.attempts, check('o')] }
  assert.equal(statusFor(clean, 'o', today).due, '2026-04-01')
  assert.equal(statusFor(clean, 'o', today).confirmed, true)
  assert.equal(quickUsed(clean, today, 'o'), true)
  for (const bad of [
    { result: 'incorrect' as const },
    { result: 'partial' as const },
    { assisted: true },
    { previousAssistance: true },
    { firstSubmission: false },
  ]) {
    const original = { ...c, attempts: [...c.attempts, check('o', bad)] }
    const saved: Course = JSON.parse(JSON.stringify(original))
    assert.equal(statusFor(saved, 'o', today).due, today)
    assert.equal(statusFor(saved, 'o', today).confirmed, false)
    assert.equal(quickPlace(saved, items(question('fresh', 'o')), today, 'o'), undefined)
    saved.attempts.push(check('o', { id: 'next', day: '2026-03-30' }))
    assert.equal(statusFor(saved, 'o', '2026-03-30').due, '2026-03-31')
  }
  const ungraded = { ...c, attempts: [...c.attempts, check('o', { result: 'ungraded' })] }
  assert.equal(quickUsed(ungraded, today, 'o'), false)
  assert.equal(statusFor(ungraded, 'o', today).due, today)
  // The due date is unaffected by a skipped session.
  const scheduled = reviewPlace(c, items(question('fresh', 'o')), today, 5)
  assert.ok(scheduled)
  assert.equal(statusFor(c, 'o', today).due, today)
})

test('a second unresolved skill holds the date until a later clean verification or ordinary practice', () => {
  const c = course('o')
  c.objectives[0].bothSkills = true
  c.attempts = [
    attempt('o', { result: 'incorrect' }),
    attempt('o', { id: 'a2', exerciseId: 'case', skill: 'apply', result: 'partial' }),
    check('o'),
  ]
  const status = statusFor(c, 'o', today)
  assert.equal(status.due, today)
  assert.equal(status.nextSkill, 'apply')
  assert.equal(status.confirmed, false)
  const practice = {
    ...c,
    attempts: [
      ...c.attempts,
      attempt('o', { origin: 'review', id: 'review', day: today, skill: 'apply', result: 'incorrect' }),
    ],
  }
  assert.equal(statusFor(practice, 'o', today).due, '2026-03-30')
  c.attempts.push(check('o', { id: 'q2', day: '2026-03-30', skill: 'apply' }))
  assert.equal(statusFor(c, 'o', '2026-03-30').due, '2026-04-02')
})

test('server guard validates local day, source item, latest evidence, assistance, local result and unique submission', () => {
  const c = course('o')
  const content = items(question('check-o', 'o'))
  const place = quickPlace(c, content, today, 'o')!
  assert.equal(place.deadline, undefined)
  const answer = check('o', { sessionId: place.id })
  const workspace = (attempts: Attempt[], progress?: Place): Workspace => ({
    current: 'b',
    books: [{ id: 'b', course: { ...c, attempts }, place: progress }],
  })
  const before = workspace(c.attempts, place)
  const after = (a: Attempt = answer) => workspace([...c.attempts, a], place)
  const valid = (old: Workspace, next: Workspace, day = today) =>
    validQuickSave(old, next, day, () => content)
  assert.ok(valid(before, after()))
  assert.ok(valid(workspace(c.attempts), after()))
  assert.ok(valid(after(), after()))
  assert.equal(valid(after(), workspace([...c.attempts, answer, answer], place)), false)
  assert.equal(valid(after(), workspace(c.attempts, place)), false)
  assert.equal(valid(after(), after({ ...answer, response: { selected: [1] } })), false)
  const consulted = workspace(c.attempts, { ...place, inputs: { 'check-o': { consulted: true } } })
  assert.equal(valid(consulted, after()), false)
  assert.equal(valid(consulted, after({ ...answer, assisted: true })), true)
  const legacy = workspace([{ ...c.attempts[0], origin: undefined }], undefined)
  assert.equal(valid(legacy, workspace([{ ...c.attempts[0], origin: 'review' }])), true)
  assert.equal(valid(before, after(), '2026-03-30'), false)
  const tomorrow = '2026-03-30'
  const overnight = after({ ...answer, day: tomorrow })
  assert.ok(valid(before, overnight, tomorrow))
  assert.equal(valid(before, overnight, today), false)
  const duplicate = { ...answer, day: tomorrow, id: 'another' }
  assert.equal(
    valid(overnight, workspace([...overnight.books[0].course.attempts, duplicate], place), tomorrow),
    false,
  )
  assert.equal(valid(workspace([...c.attempts, attempt('o', { id: 'late' })], place), after()), false)
  assert.equal(valid(before, workspace([...c.attempts, answer, { ...answer, id: 'twice' }], place)), false)
  assert.equal(valid(before, after({ ...answer, response: { selected: [2] } })), false)
  assert.equal(valid(before, after({ ...answer, response: { selected: [8] } })), false)
  assert.equal(valid(before, after({ ...answer, exerciseId: 'other' })), false)
  assert.equal(valid(before, after({ ...answer, origin: 'practice' })), false)
  assert.equal(valid(before, after({ ...answer, skill: 'apply' })), false)
  const hint = workspace(c.attempts, { ...place, inputs: { 'check-o': { hint: true } } })
  assert.equal(valid(hint, after()), false)
  assert.equal(valid(hint, after({ ...answer, assisted: true })), true)
})

test('review does not count shuffled copies twice, prefers unexposed prompts, and limits long answers', () => {
  const c = course('a', 'b')
  const fresh = question('new', 'a')
  const preview = { ...question('preview', 'a'), previewed: true }
  const content = items(preview, fresh, { ...fresh, id: 'copy' })
  assert.equal(quickPlace(c, content, today, 'a')?.exercises[0], fresh.id)
  assert.deepEqual(
    planReview(c, content, today, 10).map((s) => s.id),
    ['new', 'preview'],
  )
  const open = (id: string): Exercise => ({
    ...question('written-' + id, id),
    purpose: 'core',
    required: true,
    seconds: 360,
    type: 'open',
    criteria: ['Explain'],
    model: 'Answer',
  })
  c.attempts[0].exerciseId = 'written-a'
  c.attempts[1].exerciseId = 'written-b'
  assert.equal(planReview(c, items(open('a'), open('b')), today, 15).length, 1)
})

test('appending a reserve to an open quick check does not move an in-progress answer', () => {
  const c = course('o')
  const original = question('old-o', 'o')
  const place = quickPlace(c, items(original), today, 'o')!
  const answer = check('o', { sessionId: place.id, exerciseId: original.id })
  const workspace = (attempts: Attempt[]): Workspace => ({
    current: 'b',
    books: [{ id: 'b', place, course: { ...c, attempts } }],
  })
  const updated = items(original, question('new', 'o'))
  assert.deepEqual(quickPlace(c, updated, today, 'o')?.exercises, ['new'])
  assert.ok(validQuickSave(workspace(c.attempts), workspace([...c.attempts, answer]), today, () => updated))
})

import { closeRun, previouslyHelped, startPlace, visibleSteps } from '../lib/session'
import { partProgress } from '../lib/path'

test('a skipped quick hint survives reopening, without a fabricated answer or free verification', () => {
  const c = course('o')
  const raw = items(question('check-o', 'o'))
  const first = quickPlace(c, raw, today, 'o')!
  first.inputs = { 'check-o': { hint: true } }
  const run = closeRun(first, c.attempts, today, 8, 'finished')
  const place = quickPlace(c, raw, today, 'o')!
  const before: Workspace = { current: 'b', books: [{ id: 'b', course: c, runs: [run], place }] }
  const after = structuredClone(before)
  const answer = check('o', { sessionId: place.id })
  after.books[0].course.attempts.push(answer)
  assert.ok(previouslyHelped(before.books[0], today, 'check-o'))
  assert.equal(previouslyHelped(before.books[0], '2026-03-30', 'check-o'), false)
  assert.equal(
    validQuickSave(before, after, today, () => raw),
    false,
  )
  const tomorrow = '2026-03-30'
  answer.day = tomorrow
  assert.equal(
    validQuickSave(before, after, tomorrow, () => raw),
    false,
  )
  answer.assisted = true
  assert.ok(validQuickSave(before, after, tomorrow, () => raw))
  assert.equal(statusFor(after.books[0].course, 'o', tomorrow).due, today)
})

test('a newly limited review uses one compatible item from the raw pool, preserving the draft', () => {
  const c = course('o')
  const q1 = question('one', 'o'),
    q2 = question('two', 'o')
  const raw = items(q1, q2)
  const place = reviewPlace(c, raw, today, 5)!
  assert.equal(place.plan!.length, 2)
  const limited = changeScope(c, raw, topic('o'), { depth: 'concept', excluded: [], required: '' })
  const saved = reconcilePlan(limited, { ...place, draft: 'my draft' }, raw)
  assert.equal(saved.plan!.length, 1)
  assert.equal(saved.draft, 'my draft')
  const second = { ...q2, purpose: 'core' as const, required: true }
  const pool = items({ ...q1, purpose: 'core', required: true }, second)
  const single = reconcilePlan(limited, { ...place, plan: [place.plan![1]] }, pool)
  assert.deepEqual(single.exercises, [second.id])
})

test('old two-part order resolves the draft by exercise and keeps recap catchup isolated', () => {
  const c = course('o', 'b')
  const core = (id: string, o: string) => ({ ...question(id, o), purpose: 'core' as const, required: true })
  const raw = { ...items(core('a1', 'o'), core('a2', 'o')), b: items(core('b1', 'b')).p }
  const legacy: Place = {
    id: 'legacy',
    kind: 'study',
    parts: ['p', 'b'],
    step: 2,
    exercises: [],
    seconds: 17,
    draft: 'A1',
    consulted: true,
  }
  const limited = changeScope(c, raw, topic('b'), { depth: 'concept', excluded: [], required: '' })
  const changed = reconcilePlan(limited, legacy, raw)
  assert.equal(visibleSteps(changed.plan!)[changed.step].id, 'a1')
  assert.deepEqual(changed.inputs?.a1, { draft: 'A1', consulted: true })
  assert.equal(changed.inputs?.a2, undefined)
  const back = reconcilePlan(c, changed, raw)
  assert.equal(back.step, 2)
  assert.equal(back.draft, 'A1')
  assert.deepEqual(
    visibleSteps(back.plan!).map((s) => s.id),
    ['read:p', 'read:b', 'a1', 'a2', 'b1'],
  )
  const recap: Place = {
    ...legacy,
    step: 0,
    parts: ['p'],
    plan: [{ id: 'a1', phase: 'recap', required: true, exerciseId: 'a1', seconds: 360 }],
  }
  assert.deepEqual(reconcilePlan(limited, recap, raw).plan, recap.plan)
})

test('incompatible legacy evidence is excluded from both the remaining plan and progress', () => {
  const c = course('o')
  const raw = items({ ...question('only', 'o'), purpose: 'core', required: true })
  c.attempts = [attempt('o', { exerciseId: 'only', question: 'Which numbered standard defines ISO 27001?' })]
  const limited = changeScope(c, raw, topic('o'), { depth: 'exam', excluded: ['codes'], required: '' })
  assert.equal(partProgress('p', raw, limited).done, 0)
  const next = startPlace(
    { id: 's', kind: 'study', parts: ['p'], step: 0, seconds: 0, exercises: [] },
    raw,
    limited,
    50,
    true,
  )
  assert.deepEqual(
    next.plan!.map((s) => s.id),
    ['only'],
  )
})
