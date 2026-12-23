import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import {
  approve,
  autoGrade,
  dueObjectives,
  gapMatches,
  needsApproval,
  openGaps,
  reviewExercises,
  shuffled,
  stepsFor,
  verdict,
} from '../lib/path'
import type { Exercise, GradeOutput, ReasonedExercise } from '../lib/path-schema'
import type { Attempt, Course } from '../lib/types'
import { connect, install, rules, seen } from './fake-openai.mjs'

const data = mkdtempSync(join(tmpdir(), 'folio-path-test-'))
const previousFetch = globalThis.fetch
const previousData = process.env.FOLIO_DATA
const origin = 'http://127.0.0.1:3177'
let generate: typeof import('../lib/generate')
let local: typeof import('../lib/local')
let route: typeof import('../app/api/path/route')

const course: Course = {
  name: 'Network Security',
  examDate: '2027-01-15',
  minutes: 60,
  format: 'Written exam',
  attempts: [],
  objectives: [
    { id: 'junk', title: 'Explain Copyright Notice', chapter: 'x', minutes: 5, refs: [], prerequisites: [] },
    {
      id: 'mine',
      title: 'Added by hand',
      chapter: 'x',
      minutes: 5,
      refs: [],
      prerequisites: [],
      include: true,
    },
  ],
  sources: [
    {
      id: 'slides',
      name: 'Slides',
      kind: 'notes',
      fingerprint: 'a',
      questions: [],
      pages: [
        { number: 1, text: 'Copyright notice' },
        { number: 2, text: 'Least privilege gives the minimum permissions.' },
        { number: 3, text: '', needsAttention: true },
        { number: 4, text: 'A page the model forgets' },
      ],
    },
    {
      id: 'secret',
      name: 'Mock',
      kind: 'exam',
      heldOut: true,
      fingerprint: 'b',
      questions: [],
      pages: [{ number: 1, text: 'SET ASIDE QUESTION' }],
    },
  ],
}
const post = (body: unknown, signal?: AbortSignal) =>
  route.POST(
    new Request(origin + '/api/path', {
      method: 'POST',
      headers: { host: '127.0.0.1:3177', origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    }),
  )
function reset() {
  const db = local.database()
  db.exec('DELETE FROM paths; DELETE FROM contents; DELETE FROM images; DELETE FROM state')
  const workspace = { current: 'b', books: [{ id: 'b', course }] }
  db.prepare('INSERT INTO state VALUES(1,1,?)').run(JSON.stringify(workspace))
  generate.editPath('b', (p) => ({ ...p, consent: '2026-12-22', models: { exercises: 'small' } }))
}

before(async () => {
  process.env.FOLIO_DATA = data
  connect(data)
  install()
  local = await import('../lib/local')
  generate = await import('../lib/generate')
  route = await import('../app/api/path/route')
})
beforeEach(() => {
  seen.length = 0
  Object.assign(rules, {
    rejectImages: false,
    breakFirst: '',
    dropExercise: '',
    failExercisesFor: '',
    limitFor: '',
  })
  reset()
})
after(() => {
  globalThis.fetch = previousFetch
  if (previousData === undefined) delete process.env.FOLIO_DATA
  else process.env.FOLIO_DATA = previousData
  rmSync(data, { recursive: true, force: true })
})

test('nothing is sent before the course is authorised, and set-aside papers never are', async () => {
  generate.editPath('b', (p) => ({ ...p, consent: undefined }))
  assert.equal((await post({ action: 'skeleton', book: 'b', extend: false })).status, 403)
  assert.equal(seen.length, 0)
  generate.editPath('b', (p) => ({ ...p, consent: '2026-12-22' }))
  await generate.makeSkeleton('b', false)
  assert.equal(seen.length, 1)
  assert.doesNotMatch(JSON.stringify(seen[0].input), /SET ASIDE/)
})

test('the outline keeps only real pages and shows what was left out', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  assert.deepEqual(
    path.modules.map((m) => m.title),
    ['Principi di sicurezza'],
  )
  assert.deepEqual(path.modules[0].parts[0].objectives[0].refs, [{ sourceId: 'slides', page: 2 }])
  assert.deepEqual(
    path.skipped.map((s) => s.refs.map((r) => r.page)),
    [[1], [4]],
  )
})

test('approving the outline replaces per-slide objectives but keeps manual ones', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  assert.equal(needsApproval(path, course), true)
  const approved = approve(course, path)
  assert.equal(needsApproval(path, approved), false)
  assert.deepEqual(
    approved.objectives.map((o) => o.title),
    ['Least privilege', 'Defense in depth', 'Added by hand'],
  )
  // Its only page is an unreadable diagram, which the lesson reads as an image.
  assert.equal(approved.objectives[1].missing, false)
})

test('a module gets lessons and exercises from the models chosen for each role', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const labels: string[] = []
  await generate.makeModule('b', module.id, (label) => labels.push(label))
  assert.match(labels[0], /lezioni/)
  assert.match(labels.at(-1)!, /esercizi/)
  assert.deepEqual(
    seen.map((s: { kind: string; model: string }) => s.kind + ':' + s.model),
    ['skeleton:big', 'lesson:big', 'lesson:big', 'exercises:small', 'exercises:small'],
  )
  const contents = generate.readContents('b')
  const { lesson, exercises } = contents[module.parts[0].id]
  assert.equal(exercises.length, 5)
  assert.equal(exercises.filter((e) => e.quick).length, 1)
  const check = lesson.blocks.find((b) => b.type === 'check')
  assert.equal(check?.slot.id, exercises[0].id)
  // An hour reads both parts first and then practises. Each part is gradual.
  const steps = stepsFor(
    module.parts.map((p) => p.id),
    contents,
  )
  assert.deepEqual(
    steps.map((s) => (s.kind === 'read' ? 'read' : s.exercise.difficulty)),
    ['read', 'read', 1, 1, 2, 3, 1, 1, 2, 3],
  )
  // Generating again only fills what is missing.
  seen.length = 0
  await generate.makeModule('b', module.id, () => {})
  assert.equal(seen.length, 0)
})

test('the reasoning level follows each role and is left out when the model lacks it', async () => {
  const models = await (await post({ action: 'models' })).json()
  assert.deepEqual(
    models.map((m: { efforts: string[] }) => m.efforts),
    [
      ['low', 'medium', 'high', 'max'],
      ['low', 'medium'],
    ],
  )
  const settings = { action: 'settings', book: 'b' }
  assert.equal((await post({ ...settings, efforts: { teach: 'ultra' } })).status, 400)
  assert.equal((await post({ ...settings, efforts: { teach: 'high', exercises: 'high' } })).status, 200)
  // Changing another setting keeps the levels.
  assert.equal((await post({ ...settings, lang: 'en' })).status, 200)
  await generate.makeSkeleton('b', false)
  await generate.makeModule('b', generate.readPath('b').modules[0].id, () => {})
  assert.deepEqual(
    seen.map((s: { kind: string; effort?: string }) => s.kind + ':' + s.effort),
    ['skeleton:high', 'lesson:high', 'lesson:high', 'exercises:undefined', 'exercises:undefined'],
  )
})

test('page images are used when accepted and dropped when the plan rejects them', async () => {
  generate.saveImage('slides', 3, new Uint8Array([0xff, 0xd8]))
  await generate.makeSkeleton('b', false)
  assert.equal(seen[0].images, 1)
  const [module] = generate.readPath('b').modules
  rules.rejectImages = true
  await generate.makeModule('b', module.id, () => {})
  // Only the second part has an image. It is refused once, then only text is sent.
  assert.deepEqual(
    seen.filter((s: { kind: string }) => s.kind === 'lesson').map((s: { images: number }) => s.images),
    [0, 1, 0],
  )
  assert.equal(generate.readContents('b')[module.parts[1].id].images, 0)
})

test('invalid JSON is repaired once and missing exercises are asked for again', async () => {
  rules.breakFirst = 'skeleton'
  await generate.makeSkeleton('b', false)
  assert.deepEqual(
    seen.map((s: { repair: boolean }) => s.repair),
    [false, true],
  )
  seen.length = 0
  rules.dropExercise = 'order'
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const second = seen.filter((s: { kind: string }) => s.kind === 'exercises').at(-1)
  assert.deepEqual(
    second.input.slots.map((s: { type: string }) => s.type),
    ['order'],
  )
  assert.equal(generate.readContents('b')[module.parts[0].id].exercises.length, 4)
})

test('a part that fails leaves the other one ready and its lesson is not written twice', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  rules.failExercisesFor = 'Defense in depth'
  await assert.rejects(generate.makeModule('b', module.id, () => {}))
  assert.deepEqual(Object.keys(generate.readContents('b')), [module.parts[0].id])
  rules.failExercisesFor = ''
  seen.length = 0
  await generate.makeModule('b', module.id, () => {})
  assert.deepEqual(
    seen.map((s: { kind: string }) => s.kind),
    ['exercises'],
  )
  assert.equal(Object.keys(generate.readContents('b')).length, 2)
})

test('two modules are written together, the others wait and the outline runs alone', async () => {
  const jobs = () => generate.jobsOf('b').jobs.map((j) => j.module + ':' + (j.queued ? 'waits' : 'runs'))
  const finish = new Map<string, () => void>()
  const start = (module: string) =>
    generate.startJob(
      'b',
      { kind: 'module', module, label: 'x' },
      () => new Promise((resolve) => finish.set(module, resolve)),
    )
  const outline = () => generate.startJob('b', { kind: 'skeleton', label: 'x' }, async () => {})
  const first = start('1')
  const [second, third, fourth, fifth] = ['2', '3', '4', '5'].map(start)
  assert.deepEqual(jobs(), ['1:runs', '2:runs', '3:waits', '4:waits', '5:waits'])
  assert.throws(() => start('3'), /già in preparazione/)
  assert.throws(outline, /già in corso/)
  // Taking one out of the line leaves the rest alone, also if it already runs.
  assert.equal((await post({ action: 'dequeue', book: 'b', module: '3' })).status, 200)
  assert.equal((await post({ action: 'dequeue', book: 'b', module: '1' })).status, 200)
  await third
  assert.deepEqual(jobs(), ['1:runs', '2:runs', '4:waits', '5:waits'])
  finish.get('2')!()
  await second
  assert.deepEqual(jobs(), ['1:runs', '4:runs', '5:waits'])
  // Nothing new is sent once permission is withdrawn.
  await post({ action: 'consent', book: 'b', value: false })
  await fifth
  assert.deepEqual(jobs(), ['1:runs', '4:runs'])
  finish.get('1')!()
  finish.get('4')!()
  await Promise.all([first, fourth])
  assert.deepEqual([jobs(), finish.has('3'), finish.has('5')], [[], false, false])
  await outline()
})

test('a failed module keeps its own error, and the usage limit clears the line', async () => {
  const module = (id: string, work: () => Promise<void>) =>
    generate.startJob('b', { kind: 'module', module: id, label: 'x' }, work)
  await Promise.all([
    module('1', async () => {
      throw Error('Primo errore')
    }),
    module('2', async () => {}),
  ])
  assert.deepEqual(generate.jobsOf('b').jobErrors, [{ module: '1', message: 'Primo errore' }])
  await module('1', async () => {})
  assert.deepEqual(generate.jobsOf('b').jobErrors, [])

  await generate.makeSkeleton('b', false)
  const [{ id }] = generate.readPath('b').modules
  rules.limitFor = 'Least privilege'
  let release = () => {}
  let ran = false
  const other = module('2', () => new Promise((resolve) => (release = resolve)))
  const limited = module(id, () => generate.makeModule('b', id, () => {}))
  const waiting = module('3', async () => {
    ran = true
  })
  await Promise.all([limited, waiting])
  assert.equal(ran, false)
  const { jobErrors } = generate.jobsOf('b')
  assert.deepEqual(
    jobErrors.map((e) => e.module),
    [id, '3'],
  )
  for (const { message } of jobErrors) assert.match(message, /limite di utilizzo/)
  release()
  await other
})

test('a lesson knows which topics belong to the other parts', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const lessons = seen.filter((s: { kind: string }) => s.kind === 'lesson')
  assert.deepEqual(
    lessons.map((s: { input: { otherParts: unknown } }) => s.input.otherParts),
    [
      [{ module: module.title, part: 'Difendere a strati', objectives: ['Defense in depth'] }],
      [{ module: module.title, part: 'Limitare i privilegi', objectives: ['Least privilege'] }],
    ],
  )
})

test('new material extends the path without touching finished modules', async () => {
  await generate.makeSkeleton('b', false)
  const before = generate.readPath('b').modules
  await assert.rejects(generate.makeSkeleton('b', true), /nuovi materiali/)
  const extra = { ...course.sources[0], id: 'more', name: 'More', pages: [{ number: 1, text: 'Zero trust' }] }
  const workspace = {
    current: 'b',
    books: [{ id: 'b', course: { ...course, sources: [...course.sources, extra] } }],
  }
  local.database().prepare('UPDATE state SET data=?').run(JSON.stringify(workspace))
  await generate.makeSkeleton('b', true)
  const path = generate.readPath('b')
  assert.deepEqual(path.modules[0], before[0])
  assert.equal(path.modules[1].title, 'Zero Trust')
  assert.deepEqual(path.modules[1].parts[0].objectives[0].refs, [{ sourceId: 'more', page: 1 }])
})

test('an English answer gets separate language feedback and the English question', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const send = async (answer: string, lang: string) =>
    (await post({ action: 'grade', book: 'b', exercise: exercise.id, answer, lang })).json()
  const english = await send('You must to give read-only access', 'en')
  assert.equal(seen.at(-1).input.question, 'Which permissions do you give Marta?')
  assert.equal(english.english.corrections.length, 1)
  assert.equal(verdict(exercise as ReasonedExercise, english), 'partial')
  const italian = await send('Sola lettura fino a fine giornata', 'it')
  assert.equal(italian.english, undefined)
  assert.equal(verdict(exercise as ReasonedExercise, italian), 'correct')
})

test('interrupting a grade aborts the upstream request without retrying it', async (t) => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const controller = new AbortController()
  const fake = globalThis.fetch
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith('/responses')) return fake(input, init)
    controller.abort()
    init?.signal?.throwIfAborted()
    throw Error('Upstream request was not cancelled')
  })
  const response = await post(
    { action: 'grade', book: 'b', exercise: exercise.id, answer: 'draft', lang: 'it' },
    controller.signal,
  )
  assert.equal(response.ok, false)
  assert.match((await response.json()).error, /aborted/i)
  assert.equal(fetch.mock.callCount(), 2) // One model lookup and one grade.
})

test('clarifications respect consent, the current exercise and the choice to reveal the solution', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const input = {
    question: 'Puoi spiegarmi cosa manca?',
    studentAnswer: 'You must to give read-only access',
    result: 'partial',
    feedback: 'Buon inizio, ma manca un aspetto.',
    review: { lang: 'en', criteria: [{ note: 'Per quanto tempo servono?' }] },
    history: [],
    revealed: false,
  }
  const request = { action: 'clarify', book: 'b', exercise: exercise.id, input }
  seen.length = 0
  assert.equal((await post({ ...request, exercise: 'missing' })).status, 404)
  assert.equal((await post({ ...request, input: { ...input, question: '  ' } })).status, 400)
  assert.equal(seen.length, 0)
  const { reply } = await (await post(request)).json()
  assert.match(reply, /chiave/)
  const first = seen[0].input
  assert.equal(first.exercise.question, exercise.questionEn)
  assert.equal(first.exercise.context, exercise.contextEn)
  assert.equal(first.studentAnswer, input.studentAnswer)
  assert.equal(first.feedback, input.feedback)
  assert.deepEqual(first.pages, ['Least privilege gives the minimum permissions.'])
  assert.doesNotMatch(JSON.stringify(first), /SET ASIDE|Limita la durata|end of the day/)
  const history = [{ question: input.question, reply }]
  await post({ ...request, input: { ...input, history, revealed: true, question: 'E in questo caso?' } })
  assert.deepEqual(seen[1].input.history, history)
  assert.match(JSON.stringify(seen[1].input), /end of the day/)
  generate.editPath('b', (p) => ({ ...p, consent: undefined }))
  assert.equal((await post(request)).status, 403)
  assert.equal(seen.length, 2)
})

const base = {
  id: 'e',
  objectiveId: 'o',
  skill: 'explain' as const,
  difficulty: 1,
  focus: 'f',
  refs: [],
  question: 'q',
  hint: 'h',
  explanation: 'x',
}
test('answers graded by the app are right, partial or wrong', () => {
  const option = (correct: boolean, text: string) => ({ correct, text, why: 'w' })
  const choice: Exercise = {
    ...base,
    type: 'choice',
    options: [option(true, 'a'), option(true, 'b'), option(false, 'c')],
  }
  assert.equal(autoGrade(choice, { selected: [0, 1] }).result, 'correct')
  assert.equal(autoGrade(choice, { selected: [0] }).result, 'partial')
  assert.equal(autoGrade(choice, { selected: [0, 2] }).result, 'incorrect')
  const order: Exercise = { ...base, type: 'order', steps: ['1', '2', '3', '4'] }
  assert.equal(autoGrade(order, { texts: ['1', '2', '3', '4'] }).result, 'correct')
  assert.equal(autoGrade(order, { texts: ['2', '3', '4', '1'] }).result, 'partial')
  assert.equal(autoGrade(order, { texts: ['4', '3', '2', '1'] }).result, 'incorrect')
  assert.notDeepEqual(shuffled(order.steps, 'e'), order.steps)
  assert.deepEqual(shuffled(order.steps, 'e'), shuffled(order.steps, 'e'))
})

test('a typing slip is accepted but a different term is not', () => {
  const gap = (answer: string) => ({ answer, accept: [] })
  assert.equal(gapMatches(gap('Least-Privilege'), ' least privilege '), true)
  assert.equal(gapMatches(gap('authentication'), 'autentication'), true)
  assert.equal(gapMatches(gap('asymmetric'), 'symmetric'), false)
  assert.equal(gapMatches(gap('authentication'), 'authorization'), false)
  assert.equal(gapMatches(gap('IKEv2 SA'), 'IKEv1 SA'), false)
  assert.equal(gapMatches(gap('integrity'), ''), false)
})

test('the verdict follows the criteria', () => {
  const open = { ...base, type: 'open', criteria: ['a', 'b'], model: 'm' } as unknown as ReasonedExercise
  const grade = (a: string, b: string, gradable = true) =>
    ({
      gradable,
      feedback: 'f',
      criteria: [
        { id: 'C1', met: a },
        { id: 'C2', met: b },
      ],
    }) as unknown as GradeOutput
  assert.equal(verdict(open, grade('yes', 'yes')), 'correct')
  assert.equal(verdict(open, grade('yes', 'no')), 'partial')
  assert.equal(verdict(open, grade('no', 'no')), 'incorrect')
  assert.equal(verdict(open, grade('yes', 'yes', false)), 'ungraded')
  const claim = { ...open, type: 'truefalse', answer: false } as ReasonedExercise
  assert.equal(verdict(claim, grade('yes', 'yes'), true), 'incorrect')
  assert.equal(verdict(claim, grade('no', 'no'), false), 'partial')
})

test('gaps stay open after a later success elsewhere, and confident mistakes come back first', () => {
  const objective = (id: string) => ({
    ...course.objectives[0],
    id,
    title: id,
    guided: true,
  })
  const attempt = (objectiveId: string, exerciseId: string, result: Attempt['result'], more = {}) =>
    ({
      id: objectiveId + exerciseId,
      sessionId: 's',
      objectiveId,
      exerciseId,
      result,
      day: '2026-12-22',
      skill: 'explain',
      assisted: false,
      seconds: 60,
      ...more,
    }) as Attempt
  const studied: Course = {
    ...course,
    guided: true,
    objectives: ['unsure', 'sure', 'fine'].map(objective),
    attempts: [
      attempt('unsure', 'e1', 'incorrect', { gap: 'durata', confidence: 1 }),
      attempt('unsure', 'e2', 'correct'),
      attempt('sure', 'e3', 'incorrect', { confidence: 3 }),
      attempt('fine', 'e4', 'correct'),
    ],
  }
  assert.deepEqual(
    openGaps(studied, '2026-12-22').map((g) => g.objective.id),
    ['sure', 'unsure'],
  )
  assert.equal(openGaps(studied, '2026-12-22')[1].gap, 'durata')
  assert.equal(dueObjectives(studied, '2026-12-22').length, 0)
  const exercise = (id: string, objectiveId: string) =>
    ({ ...base, id, objectiveId, type: 'order', steps: ['1', '2', '3'] }) as Exercise
  const contents = {
    p: {
      images: 0,
      lesson: { blocks: [], summary: [], practice: [] },
      exercises: [
        exercise('e2', 'unsure'),
        exercise('e1', 'unsure'),
        exercise('e3', 'sure'),
        exercise('e4', 'fine'),
        exercise('new', 'fine'),
      ],
    },
  }
  assert.deepEqual(
    reviewExercises(studied, contents, '2026-12-23').map((e) => e.id),
    ['e3', 'e1', 'e2', 'new', 'e4'],
  )
})

test('generation snapshots are immutable across setting changes and retries', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const snapshot = generate.captureGeneration('b', module.id, 'en')
  assert.equal(snapshot.version, 2)
  assert.deepEqual(
    snapshot.parts,
    module.parts.map((part) => part.id),
  )
  generate.editPath('b', (path) => ({ ...path, lang: 'it' }))
  assert.deepEqual(generate.captureGeneration('b', module.id), snapshot)
  await generate.makeModule('b', module.id, () => {})
  const saved = generate.readContents('b')
  for (const id of snapshot.parts) {
    assert.equal(saved[id].generation?.lang, 'en')
    assert.ok(saved[id].exercises.every((exercise) => exercise.purpose && exercise.seconds! > 0))
  }
})
