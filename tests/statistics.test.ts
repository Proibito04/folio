import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shift } from '../lib/dates'
import { changeScope, undoScope } from '../lib/scope'
import { itemIdentity } from '../lib/session'
import type { Contents, StudyPath } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { reviewPlace } from '../lib/review'
import { courseStatistics, requiredProgress } from '../lib/statistics'
import type { Attempt, Notebook, Run } from '../lib/types'

const today = '2026-03-30'
const topic = {
  id: 'isms',
  title: 'Sicurezza',
  chapter: 'A',
  guided: true,
  minutes: 10,
  refs: [],
  prerequisites: [],
}
function book(...attempts: Attempt[]): Notebook {
  return {
    id: 'personal',
    course: {
      guided: true,
      name: 'Reti',
      format: '',
      examDate: '2026-05-01',
      minutes: 50,
      objectives: [topic, { ...topic, id: 'firewall' }],
      attempts,
      sources: [],
    },
  }
}
function attempt(id: string, ago: number, patch: Partial<Attempt> = {}): Attempt {
  return {
    id,
    day: shift(today, -ago),
    sessionId: 'session-' + id,
    exerciseId: 'item-' + id,
    objectiveId: topic.id,
    skill: 'explain',
    origin: 'practice',
    firstSubmission: true,
    assisted: false,
    previousAssistance: false,
    question: id,
    fingerprint: id,
    result: 'correct',
    answer: 'A',
    feedback: 'Feedback',
    seconds: 45,
    ...patch,
  }
}
function run(id: string, patch: Partial<Run> = {}): Run {
  return {
    id,
    day: today,
    kind: 'study',
    status: 'finished',
    seconds: 300,
    elapsed: 360,
    planned: 3000,
    timing: { read: 240, q: 60 },
    steps: [
      { id: 'read', phase: 'read', seconds: 2100, required: true },
      { id: 'q', phase: 'inline', objectiveId: topic.id, seconds: 60, required: true },
    ],
    missed: [],
    ...patch,
  }
}
const prior = attempt('prior', 3)

test('empty samples have no denominator, no invented sessions and no demo coverage', () => {
  const b = book(attempt('demo-a', 4), attempt('demo-b', 0), attempt('stored', 1, { sessionId: 'demo-1' }))
  b.runs = [run('demo-1')]
  const { delayed, time, progress, pilot } = courseStatistics(b, today)
  assert.equal(delayed.total, 0)
  assert.equal(progress.covered, 0)
  assert.equal(time.runs, 0)
  assert.deepEqual(pilot, [])
})

test('assessment date includes both endpoints and looks back across the clock change and filter', () => {
  const b = book(
    attempt('exam', 0, { origin: 'review' }),
    attempt('application', 1, { skill: 'apply', origin: 'quick', result: 'incorrect' }),
    attempt('application-base', 4, { skill: 'apply' }),
    prior,
    attempt('early', 7),
    attempt('future', -3),
  )
  const before = structuredClone(b)
  const { delayed } = courseStatistics(b, today, shift(today, -1))
  assert.equal(delayed.total, 2)
  assert.equal(delayed.correct, 1)
  assert.deepEqual(delayed.apply, { correct: 0, total: 1 })
  assert.deepEqual(delayed.explain, { correct: 1, total: 1 })
  assert.deepEqual(
    delayed.missed.map((a) => a.id),
    ['application'],
  )
  assert.deepEqual(b, before)
})

test('only the first submission counts, including a partial answer followed by an immediate success', () => {
  const first = attempt('first', 0, { result: 'partial' })
  const retry = attempt('retry', 0, { firstSubmission: false, retryOf: first.id, previousAssistance: true })
  const { delayed } = courseStatistics(book(prior, first, retry, first, attempt('later', 0)), today)
  assert.deepEqual(delayed.missed, [first])
  assert.equal(delayed.correct, 0)
  assert.equal(delayed.total, 1)
  assert.equal(delayed.repeated, 1)
  assert.equal(delayed.assisted, 0)
})

test('yesterday’s graded practice resets the interval even if repeated or assisted, ungraded work does not', () => {
  for (const patch of [{}, { assisted: true }, { firstSubmission: false }, { origin: undefined }]) {
    const b = book(prior, attempt('middle', 1, patch), attempt('fresh', 0))
    assert.equal(courseStatistics(b, today).delayed.total, 0)
  }
  const b = book(prior, attempt('middle', 1, { result: 'ungraded' }), attempt('fresh', 0))
  assert.equal(courseStatistics(b, today).delayed.total, 1)
})

test('a different skill or topic cannot establish a baseline and demo practice cannot seed it', () => {
  const b = book(
    attempt('demo-baseline', 4),
    attempt('other', 4, { objectiveId: 'firewall' }),
    attempt('apply', 4, { skill: 'apply' }),
    attempt('new', 0),
  )
  assert.equal(courseStatistics(b, today).delayed.total, 0)
})

test('unknown provenance, assisted work and a review feedback object are not evidence of fresh unaided answers', () => {
  for (const patch of [
    { firstSubmission: undefined },
    { previousAssistance: undefined },
    { fingerprint: undefined },
    { origin: undefined, review: { lang: 'it' as const, criteria: [] } },
    { assisted: true },
    { previousAssistance: true },
    { retryOf: 'retry' },
    { linkedObjectiveId: 'other' },
  ]) {
    const b = book(prior, attempt('new', 0, { ...patch, variation: true }))
    const { delayed } = courseStatistics(b, today)
    assert.equal(delayed.total, 0)
    assert.equal(delayed.assisted, Number(!!(patch.assisted || patch.previousAssistance)))
  }
  const b = book(prior, attempt('new', 0, { origin: undefined }))
  b.completions = [{ id: 'session-new', kind: 'review', day: today, seconds: 90 }]
  assert.equal(courseStatistics(b, today).delayed.total, 1)
})

test('new IDs, mere option shuffles and normalized prompts do not create new items', () => {
  const identity = (question: string, choices: string[]) =>
    itemIdentity({
      id: 'choice',
      type: 'choice',
      objectiveId: topic.id,
      question,
      refs: [],
      difficulty: 1,
      focus: 'A',
      hint: 'Hint',
      explanation: 'Explanation',
      skill: 'explain',
      options: choices.map((text, i) => ({ text, why: 'Reason', correct: !i })),
    })
  const first = attempt('q1', 4, identity('Access granted?', ['Yes', 'No', 'Other']))
  for (const patch of [
    identity('Different stem', ['Other', 'No', 'Yes']),
    identity('ACCESS, granted!', ['A', 'B', 'C']),
    { exerciseId: first.exerciseId },
  ]) {
    const { delayed } = courseStatistics(book(first, attempt('q2', 0, patch)), today)
    assert.equal(delayed.total, 0)
    assert.equal(delayed.repeated, 1)
  }
})

test('scope changes and undo recompute gaps and the denominator without destroying history', () => {
  const b = book(prior, attempt('code', 0, { result: 'incorrect', confidence: 3, details: ['codes'] }))
  b.course = changeScope(b.course, {}, topic, { depth: 'concept', excluded: [], required: '' })
  const reduced = courseStatistics(b, today)
  assert.equal(reduced.delayed.total, 0)
  assert.equal(reduced.progress.sure, 0)
  assert.equal(reduced.progress.overdue, 1)
  assert.equal(b.course.attempts.length, 2)
  b.course = undoScope(b.course)
  const restored = courseStatistics(b, today)
  assert.equal(restored.delayed.total, 1)
  assert.equal(restored.progress.sure, 1)
  assert.equal(restored.progress.targets[0].issue?.id, 'code')
})

test('separate skills stay actionable and an objective is counted once even with two gaps', () => {
  const b = book(
    attempt('bad', 1, { result: 'partial' }),
    attempt('scenario', 1, { skill: 'apply', result: 'incorrect', confidence: 3 }),
  )
  b.course.objectives[0] = { ...topic, bothSkills: true }
  const { progress } = courseStatistics(b, today)
  assert.deepEqual(progress.targets.map((t) => t.skill).sort(), ['apply', 'explain'])
  assert.equal(progress.due, 1)
  assert.equal(progress.covered, 1)
  assert.equal(progress.confirmed, 0)
  assert.equal(progress.sure, 1)
})

test('time uses unique steps and sessions, keeps interrupted work, and never sums overlapping answer durations', () => {
  const b = book(attempt('q', 0, { seconds: 270, origin: 'inline', sessionId: 'a' }))
  const a = run('a', { status: 'interrupted' })
  const full = run('b', { planned: 5400, elapsed: 1200, status: 'expired' })
  full.steps.push(full.steps[1], { id: 'break', phase: 'break', seconds: 600, required: true })
  b.runs = [
    a,
    a,
    full,
    run('r', { kind: 'review', seconds: 80, elapsed: 125 }),
    run('old', { day: prior.day }),
  ]
  b.completions = [
    { id: 'a', day: today, kind: 'study', seconds: 300 },
    { id: 'legacy', day: today, kind: 'study', seconds: 400 },
    { id: 'known-review', day: today, kind: 'review', seconds: 20 },
  ]
  const { time } = courseStatistics(b, today, today)
  assert.equal(time.runs, 3)
  assert.equal(time.reading, 480)
  assert.equal(time.practice, 120)
  assert.equal(time.review, 100)
  assert.equal(time.breaks, 600)
  assert.equal(time.elapsed, 1685)
  assert.equal(time.unknown, 400)
  assert.deepEqual(
    time.modes.map((m) => [m.count, m.elapsed]),
    [
      [1, 360],
      [1, 1200],
    ],
  )
})

test('the first ten closed study sessions retain planned time and unfinished core work apart from recaps', () => {
  const b = book()
  const first = run('1', { status: 'interrupted', day: prior.day, missed: ['q', 'recap', 'extra'] })
  first.steps.push(
    { id: 'recap', phase: 'recap', required: true, seconds: 360 },
    { id: 'extra', phase: 'practice', required: false, seconds: 90 },
  )
  b.runs = [
    run('review', { kind: 'review' }),
    run('demo-run'),
    run('resume-recap', {
      day: shift(today, -7),
      planned: 360,
      steps: [{ id: 'recap', phase: 'recap', required: true, seconds: 360 }],
    }),
    first,
    first,
    ...Array.from({ length: 10 }, (_, i) => run(String(i + 2))),
  ]
  const { pilot } = courseStatistics(b, today, today)
  assert.equal(pilot.length, 10)
  assert.equal(pilot.at(-1)?.run.id, '10')
  assert.equal(pilot[0].core, 1)
  assert.equal(pilot[0].recaps, 1)
  assert.equal(pilot[0].run.planned, 3000)
  assert.equal(pilot[0].run.elapsed, 360)
})

test('pilot follow-up stays with the same objective and skill, irrespective of the selected period', () => {
  const b = book(
    attempt('lesson', 9, { sessionId: 'lesson' }),
    attempt('pass', 6, { origin: 'quick' }),
    attempt('wrong-skill', 5, { skill: 'apply', origin: 'review', result: 'incorrect' }),
    attempt('unknown', 4, { origin: 'review', result: 'ungraded' }),
    attempt('err', 3, { origin: 'review', result: 'partial' }),
    attempt('again', 0, { origin: 'quick' }),
  )
  b.runs = [run('lesson', { day: shift(today, -9) })]
  const { pilot, delayed } = courseStatistics(b, today, today)
  const [item] = pilot[0].outcomes.values()
  assert.equal(item.passes, 2)
  assert.equal(item.checked, 1)
  assert.equal(item.errors, 1)
  assert.deepEqual(item.delayed, { correct: 2, total: 3 })
  assert.equal(delayed.total, 1)
})

const path: StudyPath = {
  models: {},
  efforts: {},
  lang: 'it',
  exam: '',
  covered: [],
  skipped: [],
  modules: [
    {
      id: 'm',
      title: 'Reti',
      goal: '',
      parts: [{ id: 'p', title: 'Prima parte', objectives: [{ ...topic, description: '', apply: true }] }],
    },
  ],
}
function choice(id: string): Exercise {
  return {
    id,
    objectiveId: topic.id,
    type: 'choice',
    purpose: 'core',
    seconds: 60,
    required: true,
    refs: [],
    focus: 'Focus',
    difficulty: 1,
    skill: 'explain',
    question: 'Choose ' + id,
    hint: 'Hint',
    explanation: 'Explanation',
    options: ['A', 'B', 'C'].map((text, i) => ({ text: text + id, why: 'Reason', correct: !i })),
  }
}
function contents(...exercises: Exercise[]): Contents {
  return { p: { images: 0, exercises, lesson: { blocks: [], practice: [], summary: [] } } }
}

test('required work uses compatible study submissions and counts unfinished recaps independently', () => {
  const b = book(
    attempt('wrong', 1, { result: 'incorrect' }),
    attempt('ungraded', 1, { result: 'ungraded' }),
    attempt('old-review', 1, { origin: undefined }),
    attempt('quick', 1, { origin: 'quick' }),
  )
  b.completions = [{ id: 'session-old-review', kind: 'review', day: shift(today, -1), seconds: 20 }]
  b.runs = [
    run('unfinished', {
      steps: [{ id: 'joint', objectiveId: topic.id, phase: 'recap', required: true, seconds: 180 }],
      missed: ['joint'],
    }),
  ]
  const raw = contents(
    ...b.course.attempts.map((a) => choice(a.exerciseId!)),
    { ...choice('reserve'), purpose: 'reserve' },
    { ...choice('extra'), purpose: 'consolidation', required: false },
    { ...choice('joint'), purpose: 'joint', linkedObjectiveId: 'firewall' },
  )
  assert.deepEqual(requiredProgress(b, today, path, raw), { done: 2, total: 4, recaps: 1 })
  b.course.attempts.push(
    attempt('joint', 0, { exerciseId: 'joint', origin: 'recap', linkedObjectiveId: 'firewall' }),
  )
  assert.deepEqual(requiredProgress(b, today, path, raw), { done: 2, total: 4, recaps: 0 })
  b.course = changeScope(b.course, raw, topic, { depth: 'concept', required: '', excluded: [] })
  assert.deepEqual(requiredProgress(b, today, path, raw), { done: 1, total: 1, recaps: 0 })
})

test('the first actionable target opens a timed review restricted to the missed skill and objective', () => {
  const b = book(
    attempt('mistake', 0, { result: 'incorrect', confidence: 3, skill: 'apply' }),
    attempt('other', 2, { objectiveId: 'firewall' }),
  )
  const raw = contents(
    { ...choice('wrong-topic'), objectiveId: 'firewall', purpose: 'reserve' },
    { ...choice('wrong-skill'), purpose: 'reserve' },
    { ...choice('case'), purpose: 'reserve', skill: 'apply' },
  )
  const [target] = courseStatistics(b, today).progress.targets
  assert.equal(target.skill, 'apply')
  assert.equal(target.early, true)
  const place = reviewPlace(b.course, raw, today, 5, target)
  assert.deepEqual(place?.exercises, ['case'])
  assert.equal(place?.minutes, 5)
  assert.equal(place?.kind, 'review')
})

test('standalone practice uses normalized written prompts and a retried stem cannot pass as fresh', () => {
  const b = book(prior, attempt('next', 0))
  b.course.guided = false
  for (const a of b.course.attempts) {
    delete a.exerciseId
    delete a.fingerprint
  }
  assert.equal(courseStatistics(b, today).delayed.total, 1)
  b.course.attempts[1].question = ' PRIOR? '
  assert.equal(courseStatistics(b, today).delayed.total, 0)
})

test('quick passes do not leak across skills, sessions, or time windows in the pilot', () => {
  const b = book(
    attempt('first', 10, { sessionId: 'one' }),
    attempt('case', 10, { sessionId: 'one', skill: 'apply' }),
    attempt('assisted', 9, { origin: 'quick', previousAssistance: true }),
    attempt('pass', 7, { origin: 'quick', skill: 'apply' }),
    attempt('again', 6, { sessionId: 'two' }),
    attempt('bad', 4, { origin: 'review', skill: 'apply', result: 'incorrect' }),
    attempt('later', 3, { origin: 'quick' }),
    attempt('good', 1, { origin: 'review' }),
  )
  b.runs = [run('one', { day: shift(today, -10) }), run('two', { day: shift(today, -6) })]
  const {
    pilot: [first, second],
  } = courseStatistics(b, today, today)
  assert.equal(first.outcomes.get('isms:explain')?.passes, 0)
  assert.equal(first.outcomes.get('isms:apply')?.errors, 1)
  assert.equal(second.outcomes.get('isms:explain')?.checked, 1)
  assert.equal(second.outcomes.get('isms:explain')?.errors, 0)
})

test('a legacy interruption with only an active clock cannot infer elapsed minutes or phase time', () => {
  const b = book(attempt('legacy', 1, { origin: undefined, seconds: 290 }))
  b.runs = [run('session-legacy', { status: 'interrupted', steps: [], timing: {}, planned: 0, elapsed: 300 })]
  const { time, pilot } = courseStatistics(b, today)
  assert.equal(time.unknown, 300)
  assert.equal(time.runs, 0)
  assert.equal(time.elapsed, 0)
  assert.equal(time.reading + time.practice + time.review, 0)
  assert.equal(pilot.length, 0)
})

test('approved guided objectives still count with a syllabus and only notes as evidence', () => {
  const b = book(prior)
  b.course.objectives[0].outOfScope = true
  const { progress } = courseStatistics(b, today)
  assert.equal(progress.covered, 1)
  assert.equal(progress.overdue, 1)
  assert.equal(requiredProgress(b, today, path, contents(choice(prior.exerciseId!))).done, 1)
})

test('catch-up and baseline activities do not consume a pilot slot or bias mode averages', () => {
  const b = book(prior)
  b.runs = [run('remaining', { purpose: 'remaining' }), run('baseline', { purpose: 'baseline' }), run('full')]
  b.completions = [{ id: 'target', day: today, kind: 'session', reviewOnly: true, seconds: 250 }]
  const { pilot, time } = courseStatistics(b, today)
  assert.deepEqual(
    pilot.map((p) => p.run.id),
    ['full'],
  )
  assert.equal(time.modes[0].count, 1)
  assert.equal(time.review, 250)
  assert.equal(time.unknown, 0)
})

test('a concept-only pilot tracks the short estimate separately from the format limit', () => {
  const b = book(prior)
  b.runs = [
    run('short', {
      steps: [
        { id: 'read', phase: 'read', seconds: 180, required: true },
        { id: 'q', phase: 'practice', seconds: 60, required: true },
        { id: 'oral', phase: 'oral', seconds: 60, required: false },
      ],
    }),
  ]
  const [short] = courseStatistics(b, today).pilot
  assert.equal(short.run.planned, 3000)
  assert.equal(short.estimate, 300)
})

test('option pilot denominators include only eligible delayed ordinary review choices', () => {
  const b = book(
    attempt('first', 15),
    attempt('shown', 12, { origin: 'review', choiceDisplay: 'immediate' }),
    attempt('prompted', 9, {
      origin: 'review',
      choiceDisplay: 'recall-first',
      beforeOptions: 4,
      result: 'incorrect',
    }),
    attempt('help', 6, { origin: 'review', choiceDisplay: 'recall-first', assisted: true }),
    attempt('quick', 3, { origin: 'quick', choiceDisplay: 'immediate' }),
  )
  const { options } = courseStatistics(b, today).delayed
  assert.deepEqual(options.immediate, { correct: 1, total: 1 })
  assert.deepEqual(options['recall-first'], { correct: 0, total: 1 })
  assert.equal(courseStatistics(b, today, shift(today, -10)).delayed.options.immediate.total, 0)
})
