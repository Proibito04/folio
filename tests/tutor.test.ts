import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoCourse, sampleCourse } from '../lib/sample'
import { gradeAnswer, lessonFor } from '../lib/tutor'
import { importSource, textPages } from '../lib/materials'
import type { Activity, Course, Skill } from '../lib/types'

const activity = (objectiveId: string, skill: Skill = 'explain'): Activity => ({
  objectiveId,
  skill,
  minutes: 5,
  reason: 'Today',
  kind: 'new',
})
const empty: Course = {
  name: 'Botany',
  format: 'Written exam',
  examDate: '2027-01-15',
  minutes: 15,
  sources: [],
  objectives: [],
  attempts: [],
}
const passage =
  'Photosynthesis is the process by which plants use sunlight to make sugars. For example, a leaf absorbs light during the day.'
const botany = () => importSource(empty, { name: 'Plants', kind: 'notes', pages: textPages(passage) })

test('the sample keeps separate note pages and an 8-point practice exercise', () => {
  const course = sampleCourse('2026-12-22')
  assert.equal(course.attempts.length, 0)
  assert.equal(course.examDate, '2027-01-15')
  assert.equal(course.minutes, 15)
  assert.equal(course.objectives.length, 12)
  assert.equal(new Set(course.objectives.map((o) => o.chapter)).size, 3)
  assert.deepEqual(
    course.objectives.slice(0, 2).map((o) => o.refs[0].page),
    [27, 32],
  )
  assert.equal(course.sources.filter((s) => s.kind === 'exam').length, 0)
  assert.equal(course.sources.find((s) => s.kind === 'practice')?.questions[0].points, 8)
  for (const o of course.objectives) {
    for (const skill of ['explain', 'apply'] as const) {
      const step = activity(o.id, skill)
      const first = lessonFor(course, step, 0)
      const variation = lessonFor(course, step, 1)
      assert.notEqual(first.question, variation.question)
      assert.ok(first.explanation && first.example && first.hint && first.keyPoints.length)
      assert.ok(
        first.refs.every((ref) =>
          course.sources.some((s) => s.id === ref.sourceId && s.pages.some((p) => p.number === ref.page)),
        ),
      )
      assert.equal(gradeAnswer(course, step, first, first.keyPoints[0]).result, 'correct', o.title)
      assert.equal(gradeAnswer(course, step, first, "I don't know").result, 'incorrect', o.title)
    }
  }
})

test('only the demo starts with sample history, and its answers pass the same checks as a student’s', () => {
  const demo = demoCourse('2027-01-01')
  assert.equal(new Set(demo.attempts.map((a) => a.objectiveId)).size, 3)
  assert.equal(demo.attempts.filter((a) => a.variation).length, 2)
  for (const attempt of demo.attempts) {
    assert.ok(attempt.id.startsWith('demo-') && !attempt.assisted)
    const step = activity(attempt.objectiveId, attempt.skill)
    const lesson = lessonFor({ ...demo, attempts: [] }, step, attempt.variation ? 1 : 0)
    assert.equal(lesson.question, attempt.question)
    assert.equal(gradeAnswer(demo, step, lesson, attempt.answer).result, 'correct')
  }
})

test('a later session avoids both a missed question and its retry, even when shortened', () => {
  const course = sampleCourse('2026-12-22')
  const step = activity('sample-least', 'apply')
  const first = lessonFor(course, step, 0)
  for (let i = 0; i < 2; i++) {
    const lesson = lessonFor(course, step, i)
    course.attempts.push({
      id: String(i),
      sessionId: 'earlier',
      objectiveId: step.objectiveId,
      day: '2026-12-22',
      skill: step.skill,
      question: lesson.question,
      assisted: false,
      seconds: 40,
      answer: 'Full access',
      ...gradeAnswer(course, step, lesson, 'Full access'),
    })
  }
  const brief = { ...step, shorter: true }
  const next = lessonFor(course, brief, 2)
  assert.ok(next.explanation.length < first.explanation.length)
  assert.ok(next.example.length && next.keyPoints.length)
  assert.ok(course.attempts.every((a) => a.question !== next.question))
  assert.equal(gradeAnswer(course, brief, next, 'Read-only for today').result, 'correct')
})

test('the pilot accepts paraphrases and identifies a clear misconception without guessing at uncertain prose', () => {
  const course = sampleCourse('2026-12-22')
  const step = activity('sample-least')
  const lesson = lessonFor(course, step, 0)
  const check = (answer: string) => gradeAnswer(course, step, lesson, answer)
  assert.equal(check('Only what they need, for as long as they need it.').result, 'correct')
  assert.equal(check('Minimum permissions for the duration of the job.').result, 'correct')
  assert.equal(check('Full access forever.').result, 'incorrect')
  assert.equal(check('The relevant rules depend on the department.').result, 'ungraded')
  assert.equal(check('Full access should never be granted.').result, 'ungraded')
  const review = activity('sample-least', 'apply')
  const prompt = lessonFor(course, review, 0)
  assert.equal(gradeAnswer(course, review, prompt, 'View only for today, no editing.').result, 'correct')
  assert.match(gradeAnswer(course, review, prompt, 'Read only').feedback, /expire/)
  assert.notEqual(gradeAnswer(course, review, prompt, 'Read only for the next year.').result, 'correct')
  const application = activity('sample-rules', 'apply')
  const question = lessonFor(course, application, 0)
  assert.equal(
    gradeAnswer(course, application, question, 'No, the merged rule allows a second service.').result,
    'correct',
  )
  const bad = gradeAnswer(course, application, question, 'Yes, shorter is always better.')
  assert.equal(bad.result, 'incorrect')
  assert.match(bad.feedback, /App/)
})

test('a practice diagram flags its exact page and waits for missing details', () => {
  const course = demoCourse('2026-12-22')
  const step = activity('sample-firewall', 'apply')
  const source = course.sources.find((s) => s.kind === 'practice')!
  const answerable = lessonFor(course, step, 0)
  source.pages[0].needsAttention = true
  const blocked = lessonFor(course, step, 0)
  assert.deepEqual(blocked.refs, [{ sourceId: source.id, page: 1 }])
  assert.equal(gradeAnswer(course, step, answerable, 'Mail').result, 'ungraded')
  source.pages[0].details = 'The second connection shown in the diagram is Mail.'
  assert.equal(gradeAnswer(course, step, lessonFor(course, step, 0), 'Mail').result, 'correct')
})

test('an offline lesson can be completed using only a pasted paragraph', async () => {
  const course = await botany()
  const step = activity(course.objectives[0].id)
  const first = lessonFor(course, step, 0)
  assert.ok(first.explanation.length && first.hint.length && first.example.length)
  assert.match(first.example, /leaf/)
  assert.doesNotMatch(first.explanation, /leaf/)
  assert.match(first.question, /____/)
  assert.notEqual(first.question, lessonFor(course, step, 1).question)
  assert.ok(passage.includes(first.keyPoints[0]))
  assert.equal(gradeAnswer(course, step, first, first.keyPoints[0].toUpperCase() + '.').result, 'correct')
  assert.equal(gradeAnswer(course, step, first, 'snow').result, 'incorrect')
  assert.equal(gradeAnswer(course, step, first, 'A longer explanation to check manually.').result, 'ungraded')
  assert.equal(course.attempts.length, 0)
})

test('brief facts get a distinct follow-up and either true or false can be checked locally', async () => {
  const course = await importSource(empty, {
    kind: 'notes',
    name: 'Places',
    pages: textPages('The capital of France is Paris.'),
  })
  const step = activity(course.objectives[0].id)
  const lesson = lessonFor(course, step, 0)
  assert.equal(gradeAnswer(course, step, lesson, 'PARIS').result, 'correct')
  const followup = lessonFor(course, step, 1)
  assert.notEqual(followup.question, lesson.question)
  assert.match(followup.question, /True or false/)
  assert.equal(gradeAnswer(course, step, followup, followup.keyPoints[0]).result, 'correct')
  assert.equal(
    gradeAnswer(course, step, followup, followup.keyPoints[0] === 'True' ? 'false' : 'true').result,
    'incorrect',
  )
})

test('no grading with unreadable, stale, held-out or absent evidence', async () => {
  const course = await botany()
  const step = activity(course.objectives[0].id)
  const lesson = lessonFor(course, step, 0)
  const answer = lesson.keyPoints[0]
  const grade = () => gradeAnswer(course, step, lesson, answer).result
  const page = course.sources[0].pages[0]
  page.needsAttention = true
  assert.equal(grade(), 'ungraded')
  page.details = 'The text is complete.'
  assert.equal(grade(), 'correct')
  assert.equal(gradeAnswer(course, step, { ...lesson, keyPoints: ['other'] }, 'other').result, 'ungraded')
  assert.equal(gradeAnswer(course, step, { ...lesson, ai: true }, answer).result, 'ungraded')
  course.sources[0].heldOut = true
  assert.equal(grade(), 'ungraded')
  assert.deepEqual(lessonFor(course, step, 0).refs, [])
  course.sources = []
  assert.equal(grade(), 'ungraded')
})

test('an exam can set a format without providing a solution, while set-aside papers stay excluded', async () => {
  const course = await importSource(await botany(), {
    name: 'Exam 1',
    kind: 'exam',
    examId: 'math1',
    pages: textPages('Multiple choice. Which statement about photosynthesis is true? A. Secret B. Another'),
  })
  const step = activity(course.objectives[0].id)
  const quiz = lessonFor(course, step, 0)
  assert.match(quiz.question, /A\..*B\./)
  assert.equal(quiz.refs.length, 2)
  assert.equal(gradeAnswer(course, step, quiz, quiz.keyPoints[0]).result, 'correct')
  const right = ['A', 'B', 'C'].find((letter) => quiz.question.includes(letter + '. ' + quiz.keyPoints[0]))
  assert.ok(right)
  assert.deepEqual(gradeAnswer(course, step, quiz, right === 'A' ? 'B' : 'A'), {
    result: 'incorrect',
    feedback: 'Correct answer · ' + right + '. ' + quiz.keyPoints[0],
  })
  assert.ok(!JSON.stringify(quiz).includes('Secret'))
  course.sources[1].heldOut = true
  const local = lessonFor(course, step, 0)
  assert.equal(local.refs.length, 1)
  assert.doesNotMatch(local.question, /A\..*B\./)
})

test('the local tutor does not infer a key from the syllabus or a bare question', async () => {
  const course = await importSource(empty, {
    kind: 'syllabus',
    name: 'Course outline',
    pages: textPages('Describe the process of photosynthesis.'),
  })
  const step = activity(course.objectives[0].id)
  const lesson = lessonFor(course, step, 0)
  assert.deepEqual(lesson.keyPoints, [])
  assert.equal(gradeAnswer(course, step, lesson, 'photosynthesis').result, 'ungraded')
})

test('the firewall exercise accepts an unambiguous alternative name for Mail', () => {
  const c = sampleCourse('2026-12-22')
  const step = activity('sample-firewall', 'apply')
  const lesson = lessonFor(c, step, 0)
  assert.equal(
    gradeAnswer(c, step, lesson, 'The second service should not be allowed. Only App on S2.').result,
    'correct',
  )
  assert.notEqual(gradeAnswer(c, step, lesson, 'The second service should be allowed.').result, 'correct')
})
