import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { shift } from '../lib/dates'
import { estimatedMinutes, examStats, planSession, statusFor } from '../lib/planner'
import { demoCourse } from '../lib/sample'
import type { Attempt, Course, Objective, Source } from '../lib/types'

const today = '2026-03-27' // crosses a daylight-saving boundary
function objective(id: string, extra: Partial<Objective> = {}): Objective {
  return { id, title: id, chapter: 'Chapter 1', minutes: 5, prerequisites: [], refs: [], ...extra }
}

function course(...ids: string[]): Course {
  return {
    name: 'Course',
    examDate: shift(today, 6),
    minutes: 20,
    format: 'Written',
    objectives: ids.map((id) => objective(id)),
    sources: [],
    attempts: [],
  }
}

function attempt(objectiveId: string, daysAgo = 0, extra: Partial<Attempt> = {}): Attempt {
  return {
    id: 'attempt',
    sessionId: 'session',
    objectiveId,
    day: shift(today, -daysAgo),
    skill: 'explain',
    result: 'correct',
    question: 'Explain',
    answer: 'Answer',
    feedback: 'Feedback',
    seconds: 300,
    assisted: false,
    ...extra,
  }
}

function paper(id: string, objectives: string[], extra: Partial<Source> = {}): Source {
  return {
    id,
    kind: 'exam',
    examId: id,
    name: id + '.pdf',
    fingerprint: id + '-hash',
    pages: [],
    questions: objectives.map((topic) => ({
      page: 1,
      text: topic,
      task: 'Explain',
      topic,
      objectiveIds: [topic],
    })),
    ...extra,
  }
}

test('recalculates the reserve for shorter sessions and missed days without making a backlog', () => {
  const c = course(...Array.from({ length: 12 }, (_, i) => String(i + 1)))
  const normal = planSession(c, today, 20)
  assert.equal(normal.days, 6)
  assert.equal(normal.remainingMinutes, 60)
  assert.equal(normal.newMinutes, 10)
  const brief = planSession(c, today, 5)
  assert.equal(brief.newMinutes, 5)
  assert.deepEqual(
    brief.activities.map((a) => a.objectiveId),
    ['1'],
  )

  c.attempts = [attempt('1')]
  const tomorrow = planSession(c, shift(today, 1), 20)
  assert.equal(tomorrow.days, 5)
  assert.equal(tomorrow.remainingMinutes, 55)
  assert.equal(tomorrow.newMinutes, 11)
  const missed = planSession(c, shift(today, 2), 20)
  assert.equal(missed.days, 4)
  assert.equal(missed.newMinutes, 14)
  assert.equal(missed.activities.filter((a) => a.objectiveId === '1').length, 1)
  assert.equal(
    missed.activities.reduce((sum, a) => sum + a.minutes, 0),
    20,
  )
  assert.equal(c.objectives.length, 12)
})

test('shows at-risk objectives including those outside the current plan and respects later capacity', () => {
  const c = course('a', 'b', 'c', 'd', 'e')
  c.examDate = shift(today, 2)
  c.minutes = 10
  const p = planSession(c, today, 5)
  assert.equal(p.shortage, 10)
  assert.deepEqual(p.atRisk, ['d', 'e'])
  assert.deepEqual(planSession(c, today, 5, true).atRisk, [])
  assert.equal(planSession(c, today, 15).shortage, 0)
  assert.equal(planSession(c, today, 20).newMinutes, 15)
  c.examDate = today
  assert.equal(planSession(c, today, 5).shortage, 20)
  c.examDate = ''
  assert.equal(planSession(c, today, 5).shortage, 0)
})

test('orders prerequisites before new topics regardless of exam frequency', () => {
  const c = course('last', 'middle', 'first', 'unrelated')
  c.objectives[0].prerequisites = ['middle']
  c.objectives[1].prerequisites = ['first']
  c.sources = [paper('exam', ['last'])]
  const ids = (minutes: number) => planSession(c, today, minutes).activities.map((a) => a.objectiveId)
  assert.deepEqual(ids(15), ['first', 'middle', 'last'])
  assert.deepEqual(ids(5), ['first'])
  assert.deepEqual(ids(20), ['first', 'middle', 'last', 'unrelated'])
  c.objectives[2].missing = true
  assert.deepEqual(ids(20), ['unrelated'])
  assert.deepEqual(planSession(c, today, 20).atRisk, ['first', 'middle', 'last'])
  c.objectives[2].missing = false
  c.objectives[2].prerequisites = ['last']
  assert.deepEqual(ids(20), ['unrelated'])
})

test('excludes material outside the syllabus and reserves time for missing material', () => {
  const c = course('gap', 'syllabus', 'extra')
  c.objectives[0].missing = true
  c.objectives[2].outOfScope = true
  const p = planSession(c, today, 15)
  assert.deepEqual(
    p.activities.map((a) => a.objectiveId),
    ['syllabus'],
  )
  assert.equal(p.remainingMinutes, 10)
  assert.deepEqual(p.atRisk, ['gap'])
  assert.equal(p.shortage, 0)
  c.objectives[2].include = true
  assert.equal(planSession(c, today, 15).remainingMinutes, 15)
})

test('adapts estimates to first-attempt times while preserving edited durations', () => {
  const c = course('a', 'b', 'c', 'd', 'e')
  c.objectives[4].manualMinutes = true
  c.attempts = ['a', 'b', 'c'].map((id) => attempt(id, 1, { seconds: 600 }))
  assert.equal(estimatedMinutes(c, c.objectives[3]), 8)
  assert.equal(estimatedMinutes(c, c.objectives[4]), 5)
  c.attempts.push(attempt('a', 0, { seconds: 40 }))
  assert.equal(planSession(c, today, 10).remainingMinutes, 13)
  assert.equal(planSession(c, today, 0).activities.length, 0)
})

test('requires a later day and two unaided responses to confirm a review', () => {
  const c = course('a')
  const status = () => statusFor(c, 'a', today)
  assert.equal(status().attempted, false)
  assert.equal(status().due, '')
  c.attempts = [attempt('a', 3), attempt('a', 3, { variation: true })]
  assert.equal(status().attempted, true)
  assert.equal(status().revisited, false)
  assert.equal(status().confirmed, false)
  assert.equal(status().due, shift(today, -2))
  c.attempts.push(attempt('a', 2, { assisted: true }))
  assert.equal(status().revisited, true)
  assert.equal(status().confirmed, false)
  assert.match(planSession(c, today, 5).activities[0].reason, /without a hint/)
  c.attempts.push(attempt('a', 1))
  assert.equal(status().confirmed, false)
  c.attempts.push(attempt('a'))
  assert.equal(status().confirmed, true)
  assert.equal(status().due, shift(today, 3))
  c.attempts.push(attempt('a', 0, { result: 'ungraded' }))
  assert.equal(status().confirmed, true)
  assert.equal(status().due, shift(today, 3))
  c.attempts.push(attempt('a', -1, { result: 'incorrect' }))
  assert.equal(status().mistake, false)
  assert.equal(statusFor(c, 'a', shift(today, 1)).mistake, true)
})

test('treats explanation and application as separate skills and reviews the actual mistake', () => {
  const c = course('a')
  c.objectives[0].bothSkills = true
  c.attempts = [attempt('a', 2), attempt('a', 1, { skill: 'apply', result: 'incorrect' })]
  const status = statusFor(c, 'a', today)
  assert.equal(status.explain, true)
  assert.equal(status.apply, false)
  assert.equal(status.confirmed, false)
  assert.equal(status.mistake, true)
  assert.equal(planSession(c, today, 5).activities[0].skill, 'apply')
  c.attempts.push(attempt('a', 1, { skill: 'apply', variation: true }))
  assert.equal(statusFor(c, 'a', today).confirmed, false)
  c.attempts.push(attempt('a'))
  assert.equal(statusFor(c, 'a', today).confirmed, true)
})

test('counts distinct complete papers and excludes standalone exercises and held-out copies', () => {
  const c = course('a', 'b')
  c.sources = [
    paper('June', ['a', 'a']),
    paper('rescan', ['a'], { examId: ' june ' }),
    paper('copy', ['a'], { fingerprint: 'June-hash' }),
    paper('exercise', ['a'], { kind: 'practice' }),
    paper('retold', ['a'], { kind: 'recalled' }),
    paper('set-aside', ['a'], { heldOut: true }),
    paper('duplicate', ['a'], { examId: 'set-aside' }),
  ]
  const stats = examStats(c, 'a')
  assert.equal(stats.label, 'Appeared on this exam')
  assert.equal(stats.total, 1)
  assert.equal(stats.count, 1)
  assert.deepEqual(stats.sourceIds, ['June'])
  assert.equal(examStats(c, 'b').label, '')
  c.sources.push(paper('May', ['a']), paper('April', ['b']))
  assert.equal(examStats(c, 'a').label, '2 of 3 exams')
})

test('prioritizes mistakes, then overdue reviews, with frequency and comparable marks as tie-breakers', () => {
  const c = course('rare', 'common', 'large', 'wrong', 'late', 'confirmed', 'fresh')
  c.attempts = [
    attempt('rare', 1),
    attempt('common', 1),
    attempt('large', 1),
    attempt('late', 2),
    attempt('wrong', 1, { result: 'incorrect' }),
    attempt('confirmed', 9),
    attempt('confirmed', 6),
  ]
  c.sources = [paper('June', ['rare', 'large', 'common']), paper('April', ['large', 'common'])]
  for (const paper of c.sources) {
    for (const q of paper.questions) q.points = q.topic === 'large' ? 8 : 2
  }
  const short = planSession(c, today, 15)
  assert.deepEqual(
    short.activities.map((a) => a.objectiveId),
    ['wrong', 'late', 'fresh'],
  )
  const long = planSession(c, today, 35)
  assert.deepEqual(
    long.activities.map((a) => a.objectiveId),
    ['wrong', 'late', 'large', 'common', 'rare', 'confirmed', 'fresh'],
  )
  delete c.sources[0].questions[0].points
  assert.equal(examStats(c, 'large').share, undefined)
})

test('prepares the sample session with a review, introduction and applied practice', () => {
  const c = demoCourse(today)
  const p = planSession(c, today, 15)
  assert.deepEqual(
    p.activities.map((a) => [a.objectiveId, a.kind, a.skill, a.minutes]),
    [
      ['sample-least', 'review', 'apply', 5],
      ['sample-depth', 'new', 'explain', 5],
      ['sample-firewall', 'practice', 'apply', 5],
    ],
  )
  assert.equal(examStats(c, 'sample-firewall').total, 0)
  c.sources.find((s) => s.kind === 'practice')!.heldOut = true
  assert.equal(planSession(c, today, 15).activities[2].kind, 'new')
})

test('short sessions balance outstanding mistakes and first attempts, while preserving deadlines', () => {
  const c = course('a', 'b')
  c.attempts = [attempt('a', 1, { result: 'incorrect' })]
  const short = planSession(c, today, 5)
  assert.equal(short.newMinutes, 0)
  assert.deepEqual(
    short.activities.map((a) => a.objectiveId),
    ['a'],
  )
  c.attempts.push(attempt('a', 0, { sessionId: 'second', result: 'incorrect' }))
  const tomorrow = planSession(c, shift(today, 1), 5)
  assert.deepEqual(
    tomorrow.activities.map((a) => a.objectiveId),
    ['b'],
  )
  c.examDate = shift(today, 1)
  c.attempts.pop()
  const urgent = planSession(c, today, 5)
  assert.equal(urgent.newMinutes, 5)
  assert.deepEqual(
    urgent.activities.map((a) => a.objectiveId),
    ['b'],
  )
  assert.equal(planSession(c, today, 3).activities[0].shorter, true)
  assert.equal(planSession(c, today, 5, true).activities[0].shorter, true)
})

test('prioritizes high-value question formats only once both skills have been demonstrated', () => {
  const c = course('a')
  c.objectives[0].bothSkills = true
  const p = paper('test', ['a', 'a'])
  p.questions[0].points = 1
  p.questions[1].task = 'Apply'
  p.questions[1].points = 9
  c.sources = [p]
  c.attempts = [attempt('a', 4, { skill: 'apply' })]
  assert.equal(planSession(c, today, 10).activities[0].skill, 'explain')
  c.attempts.unshift(attempt('a', 5))
  assert.equal(planSession(c, today, 10).activities[0].skill, 'apply')
  delete p.questions[0].points
  assert.equal(planSession(c, today, 10).activities[0].skill, 'explain')
})
