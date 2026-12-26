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
  shuffled,
  stepsFor,
  verdict,
} from '../lib/path'
import { lessonOutput, type Exercise, type GradeOutput, type ReasonedExercise } from '../lib/path-schema'
import type { Attempt, Course } from '../lib/types'
import { connect, install, rules, seen } from './fake-openai.mjs'
import {
  changeScope,
  compatibleAttempt,
  missingObjectives,
  practiceGaps,
  optionalBlocks,
  reportError,
  reviewEligible,
  scopedContents,
  suggestDepth,
  undoScope,
} from '../lib/scope'
import { planReview } from '../lib/review'
import { buildPlan, reconcilePlan, startPlace, visibleSteps } from '../lib/session'
import { planGeneration } from '../lib/generation-plan'
import { outlineKey } from '../lib/lectures'
import { choiceItems, choiceStages } from '../lib/choices'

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
    alter: undefined,
    omitLesson: '',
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

const priorities = {
  action: 'priorities',
  book: 'b',
  text: 'Per la prova devo saper limitare i permessi al minimo indispensabile.',
}

test('priority advice needs consent and a valid teaching source before sending anything', async () => {
  await generate.makeSkeleton('b', false)
  seen.length = 0
  for (const sourceId of ['secret', 'missing'])
    assert.equal((await post({ ...priorities, sourceId })).status, 400)
  for (const text of ['   ', 'x'.repeat(30001)])
    assert.equal((await post({ ...priorities, text })).status, 400)
  generate.editPath('b', (path) => ({ ...path, consent: undefined }))
  assert.equal((await post(priorities)).status, 403)
  assert.equal(seen.length, 0)
})

test('priority advice sends a reduced outline and returns a preview without changing the course', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [first, second] = path.modules[0].parts
  const [topic] = first.objectives
  // A stale outline can reference a source that is now set aside.
  second.objectives[0].refs = [{ sourceId: 'secret', page: 1 }]
  generate.editPath('b', () => path)
  saveCourse(changeScope(course, {}, topic, { depth: 'exam', excluded: [], required: 'Private goal' }))
  const before = generate.courseOf('b')
  seen.length = 0
  for (const sourceId of ['slides', undefined]) {
    const response = await post({ ...priorities, sourceId })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      matches: [{ id: topic.id, score: 9, reason: 'IA · «limitare i permessi al minimo indispensabile»' }],
      unmatched: [],
    })
    const call = seen.at(-1)
    assert.equal(call.kind, 'priorities')
    assert.equal(call.images, 0)
    assert.deepEqual(call.input, {
      advice: priorities.text,
      topics: [
        {
          topic: 'O1',
          title: topic.title,
          description: topic.description,
          module: path.modules[0].title,
          ...(sourceId && { pages: [2] }),
        },
      ],
    })
  }
  assert.equal(seen.length, 2)
  assert.deepEqual(generate.readPath('b'), path)
  assert.deepEqual(generate.courseOf('b'), before)
  assert.deepEqual(generate.readContents('b'), {})
})

test('priority advice rejects unknown topics, invalid scores and invented evidence even after repair', async () => {
  await generate.makeSkeleton('b', false)
  for (const invalid of [
    { topic: 'O3' },
    { score: 11 },
    { score: 0 },
    { score: 5.5 },
    { quote: 'Invenzione' },
  ]) {
    Object.assign(rules, {
      alter: ({ matches }: { matches: object[] }) => ({
        matches: [{ ...matches[0], ...invalid }],
        unmatched: [],
      }),
    })
    seen.length = 0
    assert.equal((await post(priorities)).status, 400)
    assert.equal(seen.length, 2)
    assert.ok(seen[1].repair)
  }
})

test('only unambiguous teaching pages survive a restored mock copy, including cached diagrams', async () => {
  const restored = structuredClone(course)
  const [slides, mock] = restored.sources
  mock.examId = 'Maggio 2026'
  slides.pages.push(
    { number: 5, text: ' set   aside QUESTION ', needsAttention: true },
    { number: 6, text: 'Ambiguous' },
    { number: 6, text: 'Another page at the same index' },
  )
  const copy = { ...slides, id: 'copy', pages: [{ number: 1, text: 'Restored scan', needsAttention: true }] }
  restored.sources.push(
    { ...copy, fingerprint: mock.fingerprint },
    { ...copy, id: 'same-date', examId: ' MAGGIO　 ２０２６ ' },
    { ...copy, id: 'ambiguous' },
    { ...copy, id: 'ambiguous', fingerprint: 'second' },
  )
  saveCourse(restored)
  const image = await import('../app/api/path/image/route')
  const jpeg = new Uint8Array([0xff, 0xd8])
  const download = (source: string, page: number, book = 'b', from = origin) =>
    image.GET(
      new Request(origin + '/api/path/image?book=' + book + '&source=' + source + '&page=' + page, {
        headers: { host: '127.0.0.1:3177', origin: from },
      }),
    )
  const upload = (source: string, page: number) =>
    image.POST(
      new Request(origin + '/api/path/image?book=b&source=' + source + '&page=' + page, {
        method: 'POST',
        headers: { host: '127.0.0.1:3177', origin },
        body: jpeg,
      }),
    )
  for (const [source, page] of [
    ['slides', 5],
    ['slides', 6],
    ['secret', 1],
    ['copy', 1],
    ['same-date', 1],
    ['ambiguous', 1],
  ] as const) {
    assert.equal((await upload(source, page)).status, 404)
    generate.saveImage(source, page, jpeg)
    assert.equal(download(source, page).status, 404)
  }
  assert.equal((await upload('slides', 3)).status, 200)
  assert.equal(download('slides', 3, 'b', 'https://other.invalid').status, 403)
  assert.equal(download('slides', 3, 'unknown').status, 404)
  assert.equal(download('slides', 2).status, 404)
  const preview = download('slides', 3)
  assert.equal(preview.headers.get('content-type'), 'image/jpeg')
  assert.equal(preview.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), jpeg)
  assert.deepEqual(generate.savedImages(restored), ['slides:3'])
  await generate.makeSkeleton('b', false)
  assert.equal(seen[0].images, 1)
  assert.equal(seen[0].input.sources.length, 1)
  assert.deepEqual(
    seen[0].input.sources[0].pages.map((p: { id: string }) => p.id),
    ['S1:1', 'S1:2', 'S1:3', 'S1:4'],
  )
  assert.deepEqual(generate.readPath('b').covered, ['slides'])
})

test('pastQuestions and depth suggestions reject copied exams, questions and unresolved pages', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const goal = module.parts[0].objectives[0]
  const restored = approve(structuredClone(course), generate.readPath('b'))
  const mock = restored.sources[1]
  mock.examId = 'Giugno A'
  const q = {
    topic: '',
    task: 'Apply',
    text: 'Design a multi-step solution',
    page: 1,
    objectiveIds: [goal.id],
  }
  const example = {
    ...mock,
    id: 'public',
    heldOut: false,
    examId: 'other',
    fingerprint: 'public',
    questions: [q],
    pages: [{ number: 1, text: 'Separate document' }],
  }
  restored.sources.push(
    { ...example, id: 'copy', fingerprint: mock.fingerprint },
    { ...example, id: 'date', examId: ' giugno   a ' },
    { ...example, id: 'missing', questions: [{ ...q, page: 9 }] },
    {
      ...example,
      questions: [
        { ...q, text: ' SET aside   question ' },
        { ...q, text: 'Public question' },
      ],
    },
  )
  assert.equal(suggestDepth(restored, goal), undefined)
  saveCourse(restored)
  await generate.makeModule('b', module.id, () => {})
  const calls = seen.filter((s: { kind: string }) => s.kind === 'exercises')
  assert.deepEqual(
    calls.map((s: { input: { pastQuestions: string[] } }) => s.input.pastQuestions),
    [['Public question'], []],
  )
  assert.doesNotMatch(JSON.stringify(calls), /design a multi-step solution|set aside question/i)
})

test('a later held-out duplicate removes old generated questions from grading and review without deleting history', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const before = generate.readContents('b')
  const exercise = before[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const restored = structuredClone(course)
  assert.equal(reviewEligible(restored, exercise), true)
  const protectedCourse = structuredClone(restored)
  protectedCourse.sources[1].fingerprint = protectedCourse.sources[0].fingerprint
  saveCourse(protectedCourse)
  seen.length = 0
  assert.equal(reviewEligible(protectedCourse, exercise), false)
  assert.equal(compatibleAttempt(protectedCourse, { refs: exercise.refs } as Attempt), false)
  assert.deepEqual(scopedContents(protectedCourse, before)[module.parts[0].id].exercises, [])
  assert.equal(
    (await post({ action: 'grade', book: 'b', exercise: exercise.id, answer: 'Answer', lang: 'it' })).ok,
    false,
  )
  await assert.rejects(generate.replaceQuestion('b', module.id, exercise.objectiveId, false), /fonte/)
  assert.equal(seen.length, 0)
  assert.deepEqual(generate.readContents('b'), before)
})

for (const stage of ['skeleton', 'lesson', 'exercises']) {
  for (const change of ['renewed consent', 'held-out source']) {
    test(stage + ' rechecks ' + change + ' after the model lookup', async (t) => {
      const current = structuredClone(course)
      if (stage !== 'skeleton') await generate.makeSkeleton('b', false)
      const [module] = generate.readPath('b').modules
      if (module) {
        generate.editPath('b', (path) => ({
          ...path,
          modules: [{ ...module, parts: module.parts.slice(0, 1) }],
        }))
        current.sources.push({
          ...current.sources[1],
          id: 'past',
          fingerprint: 'past',
          name: 'Public',
          heldOut: false,
          pages: [{ number: 1, text: 'Example task' }],
          questions: [
            {
              topic: '',
              task: 'Apply',
              text: 'Example task',
              page: 1,
              objectiveIds: [module.parts[0].objectives[0].id],
            },
          ],
        })
        saveCourse(current)
      }
      seen.length = 0
      let lookups = 0
      const fake = globalThis.fetch
      t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const result = await fake(input, init)
        if (String(input).endsWith('/models') && ++lookups === (stage === 'exercises' ? 2 : 1)) {
          if (change === 'renewed consent') {
            generate.editPath('b', (path) => ({ ...path, consent: undefined }))
            generate.editPath('b', (path) => ({ ...path, consent: '2026-12-24' }))
          } else {
            current.sources[1].fingerprint = stage === 'exercises' ? 'past' : 'a'
            saveCourse(current)
          }
        }
        return result
      })
      await assert.rejects(
        stage === 'skeleton'
          ? generate.makeSkeleton('b', false)
          : generate.makeModule('b', module.id, () => {}),
        /autorizzazione|fonte|domande/i,
      )
      assert.deepEqual(
        seen.map((s: { kind: string }) => s.kind),
        stage === 'exercises' ? ['lesson'] : [],
      )
      assert.deepEqual(generate.readContents('b'), {})
    })
  }
}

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
  assert.equal(exercises.length, 7)
  assert.equal(exercises.filter((e) => e.quick).length, 1)
  const check = lesson.blocks.find((b) => b.type === 'check')
  assert.equal(check?.slot.id, exercises[0].id)
  assert.deepEqual(
    exercises.map((e) => e.purpose),
    ['inline', 'core', 'core', 'core', 'recap', 'consolidation', 'reserve'],
  )
  assert.deepEqual(
    exercises.map((e) => e.type),
    ['choice', 'cloze', 'choice', 'choiceJustify', 'case', 'choice', 'choice'],
  )
  for (const part of module.parts) {
    const { lesson, exercises } = contents[part.id]
    assert.equal(contents[part.id].generation?.version, 4)
    assert.equal(lesson.blocks.filter((b) => b.type === 'check').length, part === module.parts[0] ? 1 : 0)
    const tests = exercises.filter((e) => e.choiceCount === 10)
    assert.equal(tests.length, 1)
    assert.equal(tests[0].purpose, 'core')
    assert.ok(tests[0].required)
    const plan = buildPlan([part.id], 50, contents, [])
    assert.ok(plan.some((s) => s.phase === 'practice' && s.exerciseId === tests[0].id))
    const essentials = exercises.filter((e) => e.purpose === 'inline' || e.purpose === 'core')
    assert.equal(
      essentials.reduce((total, e) => total + e.seconds!, 0),
      540,
    )
    assert.equal(exercises.filter((e) => e.purpose === 'reserve').length, 1)
    assert.deepEqual(
      exercises.filter((e) => e.purpose === 'reserve').map((e) => e.skill),
      ['apply'],
    )
    assert.ok(exercises.every((e) => e.lang === 'it' && e.knowledge && e.details && !('questionEn' in e)))
    assert.ok(
      lesson.blocks.every((b) => b.type === 'check' || b.refs?.[0].page === part.objectives[0].refs[0].page),
    )
    assert.ok(lesson.workedExample)
    for (const e of exercises) {
      if (e.type !== 'choice') continue
      if (e.quick) {
        assert.equal(e.choiceCount, undefined)
        assert.equal(e.followUps, undefined)
        continue
      }
      const expected =
        e.purpose === 'consolidation' ? 4 : e.purpose === 'reserve' ? 3 : e.skill === 'apply' ? 5 : 10
      if (expected === 10)
        assert.equal(choiceItems(e).filter((q) => q.options.filter((o) => o.correct).length > 1).length, 5)
      assert.equal(e.choiceCount, expected)
      assert.deepEqual(
        choiceItems(e).map((q) => q.stage),
        choiceStages(expected),
      )
    }
  }
  // Old paused sessions retain the original reading order even after the upgrade.
  const legacy = Object.fromEntries(
    module.parts.map(({ id }) => [
      id,
      {
        ...contents[id],
        exercises: contents[id].exercises
          .filter((e) => e.purpose !== 'reserve' && e.purpose !== 'consolidation' && e.purpose !== 'joint')
          .map((e) => ({ ...e, purpose: undefined })),
      },
    ]),
  )
  assert.deepEqual(
    stepsFor(
      module.parts.map((p) => p.id),
      legacy,
    ).map((s) => (s.kind === 'read' ? 'read' : s.exercise.difficulty)),
    ['read', 'read', 2, 2, 3, 3, 1, 2, 3, 3],
  )
  for (const step of stepsFor(
    module.parts.map((p) => p.id),
    contents,
  )) {
    if (step.kind === 'exercise')
      assert.ok(!['reserve', 'joint', 'consolidation'].includes(step.exercise.purpose ?? ''))
  }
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

const figure = {
  type: 'figure',
  objective: 'O1',
  pages: ['S1:2'],
  title: 'Il permesso di lettura',
  caption: 'La freccia verso il registro indica che Marta può leggerlo senza modificarlo.',
  box: [0, 100, 1000, 900],
}

test('a figure is a bounded crop of one page, with no supplied image or markup', () => {
  const parse = (overrides: object) =>
    lessonOutput.safeParse({ blocks: [{ ...figure, ...overrides }], summary: ['Permessi minimi'] })
  const result = parse({ url: 'https://other.invalid/image', html: '<img>', refs: [{ sourceId: 'secret' }] })
  assert.deepEqual(result.data?.blocks, [figure])
  for (const invalid of [
    { box: [0, 0, 1000] },
    { box: [-1, 0, 1000, 1000] },
    { box: [0, 0, 1000, 1001] },
    { box: [0, 0.1, 1000, 1000] },
    { box: [2, 1, 1, 4] },
    { box: [0, 10, 100, 10] },
    { pages: [] },
    { pages: ['S1:2', 'S1:3'] },
    { title: '<img src="x">' },
    { caption: 'https://other.invalid' },
    { caption: '  ' },
    { beyond: true },
  ])
    assert.equal(parse(invalid).success, false, JSON.stringify(invalid))
})

test('the original figure stays beside the explanation with server-owned references', async () => {
  saveCourse({ ...course, name: 'Illustrated permissions' })
  generate.saveImage('slides', 2, new Uint8Array([0xff, 0xd8]))
  generate.saveImage('slides', 3, new Uint8Array([1, 2]))
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const [part, other] = module.parts
  const contents = generate.readContents('b')
  const { blocks } = contents[part.id].lesson
  assert.deepEqual(
    blocks.slice(1, 4).map((b) => b.type),
    ['definition', 'figure', 'example'],
  )
  const crop = blocks[2]
  assert.ok(crop.type === 'figure')
  assert.deepEqual(crop.refs, [{ sourceId: 'slides', page: 2 }])
  assert.equal(crop.objectiveId, part.objectives[0].id)
  assert.deepEqual(crop.box, [50, 450, 950, 900])
  assert.match(crop.caption, /Marta/)
  assert.ok(!('pages' in crop || 'objective' in crop || 'url' in crop))
  assert.equal(contents[other.id].images, 0)
  assert.equal(
    contents[other.id].lesson.blocks.some((b) => b.type === 'figure'),
    false,
  )
  const narrowed = changeScope(course, contents, part, { depth: 'concept', excluded: [], required: '' })
  assert.ok(optionalBlocks(narrowed, part, contents[part.id]).has(2))
  for (const call of seen.filter((s: { kind: string }) => s.kind === 'exercises'))
    assert.doesNotMatch(JSON.stringify(call.input.lesson), /"figure"|image\/jpeg/)
})

test('a concept lesson keeps the illustration, one reading check and a recognition test', async () => {
  const illustrated = { ...course, name: 'Illustrated concepts' }
  saveCourse(illustrated)
  generate.saveImage('slides', 2, new Uint8Array([0xff, 0xd8]))
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [module] = path.modules
  const [part] = module.parts
  const simple = changeScope(approve(illustrated, path), {}, part, {
    depth: 'concept',
    excluded: [],
    required: '',
  })
  saveCourse(simple)
  await generate.makeModule('b', module.id, () => {})
  const content = scopedContents(simple, generate.readContents('b'))[part.id]
  assert.deepEqual(
    content.lesson.blocks.map((b) => b.type),
    ['text', 'figure', 'example', 'check'],
  )
  const quiz = content.exercises.find((e) => e.choiceCount === 10)
  assert.ok(quiz?.type === 'choice')
  assert.deepEqual(
    choiceItems(quiz).map((q) => q.stage),
    choiceStages(10, true),
  )
  assert.deepEqual(
    buildPlan([part.id], 50, { [part.id]: content }, []).map((s) => s.phase),
    ['read', 'inline', 'practice', 'oral'],
  )
  assert.equal(optionalBlocks(simple, part, content).size, 0)
  assert.equal(content.exercises.filter((e) => e.purpose === 'core').length, 1)
})

test('a figure needs both an attached page image and the correct objective, including on repair', async (t) => {
  const current = structuredClone(course)
  const pages = Array.from({ length: 16 }, (_, i) => ({
    number: i + 1,
    text: 'Slide ' + (i + 1),
    needsAttention: i === 15,
  }))
  current.sources[0].pages = pages
  saveCourse(current)
  for (const p of pages) generate.saveImage('slides', p.number, new Uint8Array([0xff, 0xd8]))
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const [first, second] = module.parts
  const refs = pages.map((p) => ({ sourceId: 'slides', page: p.number }))
  first.objectives[0].refs = refs.slice(0, 15)
  first.objectives.push({ ...second.objectives[0], refs: refs.slice(15) })
  generate.editPath('b', (path) => ({ ...path, modules: [{ ...module, parts: [first] }] }))
  const fake = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake(input, init)
    if (!String(input).endsWith('/responses')) return response
    const call = seen.at(-1)
    if (call.kind !== 'lesson') return response
    const { content } = JSON.parse(String(init?.body)).input[0]
    // The flagged last slide gets priority within the 14-image budget.
    assert.equal(call.images, 14)
    assert.equal(content[1].text, 'Image of page S1:16')
    assert.ok(!content.some((c: { text?: string }) => c.text === 'Image of page S1:15'))
    const lesson = JSON.parse(call.output)
    // First cite O2's image on O1, then O1's page that was sent as text only.
    lesson.blocks.splice(1, 0, { ...figure, pages: [call.repair ? 'S1:15' : 'S1:16'] })
    const delta = { type: 'response.output_text.delta', delta: JSON.stringify(lesson) }
    return new Response('data: ' + JSON.stringify(delta) + '\n\ndata: {"type":"response.completed"}\n\n')
  })
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /contenuto non valido/,
  )
  assert.equal(seen.at(-1).repair, true)
  assert.deepEqual(generate.readContents('b'), {})
})

test('a rejected image falls back to text without disabling images for later requests', async (t) => {
  generate.saveImage('slides', 3, new Uint8Array([0xff, 0xd8]))
  await generate.makeSkeleton('b', false)
  assert.equal(seen[0].images, 1)
  const [module] = generate.readPath('b').modules
  const fake = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/responses')) {
      const body = JSON.parse(String(init?.body))
      if (body.instructions.includes('[folio:lesson]'))
        assert.equal(body.instructions.includes('"type":"figure"'), Array.isArray(body.input[0].content))
    }
    return fake(input, init)
  })
  rules.rejectImages = true
  await generate.makeModule('b', module.id, () => {})
  // Only the second part has an image. It is refused once, then only text is sent.
  assert.deepEqual(
    seen.filter((s: { kind: string }) => s.kind === 'lesson').map((s: { images: number }) => s.images),
    [0, 1, 0],
  )
  const part = module.parts[1].id
  const textOnly = generate.readContents('b')[part]
  assert.equal(textOnly.images, 0)
  assert.ok(textOnly.lesson.blocks.every((b) => b.type !== 'figure'))
  rules.rejectImages = false
  generate.dropContents([part])
  await generate.makeModule('b', module.id, () => {})
  assert.equal(generate.readContents('b')[part].images, 1)
})

test('invalid JSON is repaired once and missing exercises are asked for again', async () => {
  rules.breakFirst = 'skeleton'
  await generate.makeSkeleton('b', false)
  assert.deepEqual(
    seen.map((s: { repair: boolean }) => s.repair),
    [false, true],
  )
  seen.length = 0
  rules.dropExercise = 'cloze'
  const [module] = generate.readPath('b').modules
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  const second = seen.filter((s: { kind: string }) => s.kind === 'exercises').at(-1)
  assert.deepEqual(
    second.input.slots.map((s: { type: string }) => s.type),
    ['cloze'],
  )
  const [a, b] = module.parts
  assert.deepEqual(Object.keys(generate.readContents('b')), [b.id])
  const draft = local.database().prepare('SELECT data FROM contents WHERE part=?').get(a.id)!
  const valid: Exercise[] = JSON.parse(String(draft.data)).exercises
  assert.equal(valid.length, 6)
  rules.dropExercise = ''
  seen.length = 0
  await generate.makeModule('b', module.id, () => {})
  assert.equal(seen.length, 1)
  assert.deepEqual(
    seen[0].input.slots.map((s: { type: string }) => s.type),
    ['cloze'],
  )
  const saved = generate.readContents('b')[a.id].exercises
  assert.equal(saved.length, 7)
  assert.deepEqual(
    saved.filter((e) => e.type !== 'cloze'),
    valid,
  )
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

function installLegacyCase(part: string) {
  const content = generate.readContents('b')[part]
  const exercise = content.exercises.find((e) => e.type === 'case')!
  Object.assign(exercise, {
    lang: undefined,
    questionEn: 'Which permissions do you give Marta?',
    contextEn: 'Marta has to read one report today.',
    modelEn: 'I would give read-only access until the end of the day.',
  })
  local.database().prepare('UPDATE contents SET data=? WHERE part=?').run(JSON.stringify(content), part)
  return exercise
}
test('an English answer gets separate language feedback and the English question on a legacy lesson', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = installLegacyCase(module.parts[0].id)
  const send = async (answer: string, lang: string) =>
    (await post({ action: 'grade', book: 'b', exercise: exercise.id, answer, lang })).json()
  const english = await send('You must to give read-only access', 'en')
  assert.equal(seen.at(-1).input.question, 'Which permissions do you give Marta?')
  assert.ok(!english.english)
  const review = await (
    await post({
      action: 'english',
      book: 'b',
      exercise: exercise.id,
      attemptId: 'legacy',
      answer: 'You must to give read-only access',
      lang: 'en',
    })
  ).json()
  assert.equal(review.english.corrections.length, 1)
  assert.equal(review.english.improved, 'You must give read-only access')
  assert.equal(review.attemptId, 'legacy')
  assert.deepEqual(seen.at(-1).input, { studentAnswer: 'You must to give read-only access' })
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
  const exercise = installLegacyCase(module.parts[0].id)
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
  assert.match(seen[0].instructions, /general knowledge/i)
  assert.match(seen[0].instructions, /In generale,/)
  assert.match(seen[0].instructions, /without disclosing the solution/i)
  assert.doesNotMatch(seen[0].instructions, /switch topics/i)
  const first = seen[0].input
  assert.equal(first.exercise.question, exercise.questionEn)
  assert.equal(first.exercise.context, exercise.contextEn)
  assert.equal(first.exercise.explanation, exercise.explanation)
  assert.equal(first.exercise.solution, undefined)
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

test('standalone chat asks the tutor to distinguish general knowledge from the lesson in English', async () => {
  const ai = await import('../app/api/ai/route')
  const input = {
    question: 'What is the difference between a role and a group?',
    exercise: { example: 'A reader only needs to open a report.' },
    history: [],
  }
  const response = await ai.POST(
    new Request(origin + '/api/ai', {
      method: 'POST',
      headers: { host: '127.0.0.1:3177', origin, 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'clarify', input: JSON.stringify(input), consent: true }),
    }),
  )
  assert.equal(response.status, 200)
  assert.deepEqual(seen[0].input, input)
  assert.match(seen[0].instructions, /general knowledge/i)
  assert.match(seen[0].instructions, /In general,/)
  assert.doesNotMatch(seen[0].instructions, /switch topics/i)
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
    ({ ...base, id, objectiveId, question: 'Sort ' + id, type: 'order', steps: [id, '2', '3'] }) as Exercise
  const contents = {
    p: {
      images: 0,
      lesson: { blocks: [], summary: [], practice: [] },
      exercises: [
        exercise('e2', 'unsure'),
        exercise('e1', 'unsure'),
        exercise('e3', 'sure'),
        exercise('e4', 'fine'),
        { ...exercise('new', 'fine'), purpose: 'reserve' as const },
      ],
    },
  }
  assert.deepEqual(
    planReview(studied, contents, '2026-12-23', 10).map((e) => e.id),
    ['e3', 'e1', 'new', 'e2', 'e4'],
  )
})

test('generation snapshots are immutable across setting changes and retries', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const snapshot = generate.captureGeneration('b', module.id, 'en')
  assert.equal(snapshot.version, 4)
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

function saveCourse(updated: Course) {
  local
    .database()
    .prepare('UPDATE state SET data=?')
    .run(JSON.stringify({ current: 'b', books: [{ id: 'b', course: updated }] }))
}

test('queued English payload and slot IDs survive a later setting change', async () => {
  await generate.startJob('b', { kind: 'skeleton', label: 'outline' }, () =>
    generate.makeSkeleton('b', false),
  )
  const [module] = generate.readPath('b').modules
  const generation = generate.captureGeneration('b', module.id, 'en')
  const hold = () => {
    let release!: () => void
    const job = generate.startJob(
      'b',
      { kind: 'module', module: crypto.randomUUID(), label: 'wait' },
      () =>
        new Promise<void>((done) => {
          release = done
        }),
    )
    return { release, job }
  }
  const a = hold(),
    b = hold()
  const queued = generate.startJob(
    'b',
    { kind: 'module', module: module.id, generation, label: 'wait' },
    (progress) => generate.makeModule('b', module.id, progress, generation),
  )
  assert.equal(generate.jobsOf('b').jobs[2].queued, true)
  await post({ action: 'settings', book: 'b', lang: 'it' })
  a.release()
  b.release()
  await Promise.all([a.job, b.job, queued])
  assert.deepEqual(generate.jobsOf('b').jobErrors, [])
  const requests = seen.filter((s: { kind: string }) => s.kind === 'exercises')
  assert.deepEqual(
    requests.map((s: { input: { language: string } }) => s.input.language),
    ['en', 'en'],
  )
  const saved = generate.readContents('b')
  for (const part of module.parts) {
    assert.deepEqual(
      saved[part.id].exercises.map((e) => e.id),
      generation.slots![part.id].map((s) => s.id),
    )
    assert.ok(saved[part.id].exercises.every((e) => e.lang === 'en' && !('questionEn' in e)))
  }
  assert.equal(
    saved[module.parts[0].id].exercises.find((e) => e.purpose === 'recap')!.question,
    'Which permissions do you give Marta?',
  )
})

test('repair only incompatible types, objective mappings and missing essential recaps', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  Object.assign(rules, {
    alter: (item: Exercise, slot: Exercise) => {
      if (slot.type === 'cloze') return { ...item, type: 'choice' }
      if (slot.purpose === 'recap') return { ...item, objective: 'O999' }
      return item
    },
  })
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  assert.deepEqual(generate.readContents('b'), {})
  const repairs = seen.filter(
    (s: { kind: string; input: { avoid: string[] } }) => s.kind === 'exercises' && s.input.avoid.length,
  )
  assert.deepEqual(
    repairs.map((s: { input: { slots: Exercise[] } }) => s.input.slots.map((o) => o.type)),
    [['cloze', 'case'], ['case']],
  )
  Object.assign(rules, { alter: undefined })
  rules.dropExercise = 'recap'
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  rules.dropExercise = ''
  await generate.makeModule('b', module.id, () => {})
  assert.equal(Object.keys(generate.readContents('b')).length, 2)
})

test('a refused exercise is requested again with the reason, and a ten-question test may list long requirements', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  let refused = false
  Object.assign(rules, {
    alter: (item: Exercise, slot: Exercise & { rejected?: string[] }) => {
      if (slot.choiceCount === 10) return { ...item, knowledge: 'x'.repeat(900) }
      if (slot.type !== 'cloze' || slot.rejected) return item
      refused = true
      return { ...item, hint: 'x'.repeat(501) }
    },
  })
  await generate.makeModule('b', module.id, () => {})
  assert.ok(refused)
  assert.equal(Object.keys(generate.readContents('b')).length, 2)
  const calls = seen.filter((s: { kind: string }) => s.kind === 'exercises')
  const slots = calls.flatMap(
    (c: { input: { slots: (Exercise & { rejected?: string[] })[] } }) => c.input.slots,
  )
  const again = slots.filter((s: { rejected?: string[] }) => s.rejected)
  assert.deepEqual(
    again.map((s: Exercise) => s.type),
    ['cloze'],
  )
  assert.match(again[0].rejected![0], /^hint: .*500/)
})

test('duplicates cannot become a fresh reserve and never block a lesson', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  let first = ''
  Object.assign(rules, {
    alter: (item: Exercise, s: Exercise) => {
      if (s.choiceCount === 10) first = item.question
      if (s.purpose === 'reserve') return { ...item, question: ' ' + first.toUpperCase() + ' !!' }
      return item
    },
  })
  await generate.makeModule('b', module.id, () => {})
  const contents = Object.values(generate.readContents('b'))
  assert.equal(contents.length, 2)
  assert.ok(contents.every((c) => !c.exercises.some((e) => e.purpose === 'reserve')))
  assert.equal(seen.filter((s: { kind: string }) => s.kind === 'exercises').length, 2)
  Object.assign(rules, { alter: undefined })
  const id = module.parts[0].objectives[0].id
  await generate.replaceQuestion('b', module.id, id, true)
  assert.equal(
    generate.readContents('b')[module.parts[0].id].exercises.filter((e) => e.purpose === 'reserve').length,
    1,
  )
  seen.length = 0
  await generate.replaceQuestion('b', module.id, id, true)
  assert.equal(seen.length, 0)
})

test('joint recap binds two verified excerpts and requires a connection criterion', async () => {
  const current = structuredClone(course)
  current.sources[0].pages[2].text = 'Use more than one safeguard.'
  saveCourse(current)
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  Object.assign(rules, {
    alter: (item: Exercise, s: Exercise) =>
      s.purpose === 'joint' ? { ...item, connection: undefined } : item,
  })
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  assert.deepEqual(Object.keys(generate.readContents('b')), [module.parts[0].id])
  const last = seen.at(-1).input
  assert.equal(last.slots.length, 1)
  assert.deepEqual(
    last.slots[0].jointOnly.map((s: { page: string }) => s.page),
    ['S1:2', 'S1:3'],
  )
  assert.equal(last.pages.length, 1)
  assert.equal(last.pages[0].id, 'S1:3')
  assert.doesNotMatch(JSON.stringify(last), /SET ASIDE/)
  Object.assign(rules, { alter: undefined })
  await generate.makeModule('b', module.id, () => {})
  const joint = generate.readContents('b')[module.parts[1].id].exercises.find((e) => e.purpose === 'joint')!
  assert.equal(joint.linkedObjectiveId, module.parts[0].objectives[0].id)
  assert.deepEqual(
    joint.refs.map((r) => r.page),
    [2, 3],
  )
  assert.equal(joint.connection, 2)
})

test('new scope rejects stale jobs, changes explicit replacements and retires old grading keys', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [module] = path.modules
  const [a, b] = module.parts
  const approved = approve(course, path)
  saveCourse(approved)
  const snapshot = generate.captureGeneration('b', module.id)
  const concept = { depth: 'concept' as const, excluded: [], required: '' }
  saveCourse(changeScope(approved, {}, a, concept))
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}, snapshot),
    /profondità/,
  )
  assert.deepEqual(Object.keys(generate.readContents('b')), [b.id])
  await generate.makeModule('b', module.id, () => {})
  const contents = generate.readContents('b')
  assert.deepEqual(
    contents[a.id].exercises.map((e) => e.purpose),
    ['inline', 'core', 'reserve'],
  )
  assert.ok(contents[a.id].exercises.every((e) => e.type === 'choice' && e.skill === 'explain'))
  assert.deepEqual(
    contents[a.id].exercises.map((e) => e.seconds),
    [30, 240, 60],
  )
  const changed = changeScope(generate.courseOf('b'), contents, b, concept)
  saveCourse(changed)
  const old = contents[b.id].exercises.find((e) => e.type === 'case')!
  seen.length = 0
  const response = await post({
    action: 'grade',
    book: 'b',
    exercise: old.id,
    lang: 'it',
    answer: 'Non occorrono dettagli.',
  })
  assert.equal(response.status, 400)
  assert.equal(seen.length, 0)
  await generate.replaceQuestion('b', module.id, b.objectives[0].id, false)
  const saved = generate.readContents('b')
  assert.deepEqual(saved[b.id].exercises.slice(0, -1), contents[b.id].exercises)
  const active = scopedContents(changed, saved)[b.id].exercises
  assert.equal(active.filter((e) => e.purpose !== 'reserve').length, 1)
  assert.equal(active[0].depth, 'concept')
})

test('the chosen option must be in bounds and the grader receives its stored text', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const item = generate
    .readContents('b')
    [module.parts[0].id].exercises.find((e) => e.type === 'choiceJustify')!
  const request = {
    action: 'grade',
    book: 'b',
    exercise: item.id,
    lang: 'it',
    answer: 'Sola lettura per la giornata',
  }
  seen.length = 0
  for (const selected of [undefined, -1, 0.4, item.options.length])
    assert.equal((await post({ ...request, selected })).status, 400)
  assert.equal(seen.length, 0)
  const selected = item.options.findIndex((o) => o.correct)
  assert.equal((await post({ ...request, selected })).status, 200)
  assert.equal(seen[0].input.selectedOption, item.options[selected].text)
})

test('all combinations of one to six objectives stay within nine minutes without dropping coverage', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const [part] = module.parts
  for (let count = 1; count <= 6; count++)
    for (let limited = 0; limited <= count; limited++) {
      const objectives = Array.from({ length: count }, (_, index) => ({
        ...part.objectives[0],
        id: String(index),
      }))
      const selection = { ...part, objectives }
      const updated = objectives
        .slice(0, limited)
        .reduce(
          (state, o) => changeScope(state, {}, o, { depth: 'concept', excluded: [], required: '' }),
          course,
        )
      const parts = [selection, { ...selection, id: 'B' }]
      const plan = planGeneration(updated, { ...module, parts }, 'it')
      for (const [index, { id }] of parts.entries()) {
        const core = plan.slots![id].filter((s) => s.purpose === 'inline' || s.purpose === 'core')
        assert.ok(core.reduce((sum, s) => sum + s.seconds!, 0) <= 540)
        const inline = core.filter((s) => s.purpose === 'inline')
        assert.equal(inline.length, index === 0 ? 1 : 0)
        assert.ok(inline.every((s) => s.type === 'choice' && s.choiceCount === undefined))
        assert.equal(core.filter((s) => s.purpose === 'core' && s.choiceCount === 10 && s.required).length, 1)
        const levels = core.map((s) => s.difficulty)
        assert.deepEqual(levels, [...levels].sort())
        assert.equal(levels[0], 1)
        if (limited !== count) assert.equal(levels.at(-1), 3)
        for (const [i, o] of objectives.entries()) {
          const own = core.filter((s) => s.purpose === 'core' && s.objectiveId === o.id)
          assert.ok(own.some((s) => s.skill === (i < limited ? 'explain' : 'apply')))
          if (i < limited) assert.equal(own.length, 1)
        }
      }
    }
})

test('model and reasoning overrides merge per role, can be cleared, and fall back at dispatch', async () => {
  const base = { action: 'settings', book: 'b' }
  await post({ ...base, models: { english: 'small' }, efforts: { english: 'low' } })
  await post({
    ...base,
    models: { selection: 'big', grade: 'gone' },
    efforts: { selection: 'high', grade: 'medium' },
  })
  const updated = generate.readPath('b')
  assert.deepEqual(updated.models, { exercises: 'small', english: 'small', selection: 'big', grade: 'gone' })
  assert.deepEqual(updated.efforts, { english: 'low', selection: 'high', grade: 'medium' })
  assert.equal((await post({ ...base, efforts: { selection: 'unknown' } })).status, 400)
  await post({ ...base, models: { selection: null }, efforts: { selection: null }, answerLang: 'en' })
  assert.deepEqual(generate.readPath('b').models, { exercises: 'small', english: 'small', grade: 'gone' })
  assert.deepEqual(generate.readPath('b').efforts, { english: 'low', grade: 'medium' })
  assert.deepEqual([generate.readPath('b').lang, generate.readPath('b').answerLang], ['it', 'en'])
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const submission = {
    book: 'b',
    exercise: exercise.id,
    attemptId: 'submission-id',
    lang: 'en',
    answer: 'You must to give read-only access',
  }
  seen.length = 0
  const responses = await Promise.all(
    ['grade', 'english'].map(async (action) => (await post({ ...submission, action })).json()),
  )
  assert.ok(responses.every((r) => r.attemptId === submission.attemptId))
  assert.equal(responses[0].english, undefined)
  assert.equal(responses[1].criteria, undefined)
  const calls = seen.map((s: { kind: string; model: string; effort: string }) => [s.kind, s.model, s.effort])
  assert.deepEqual(calls.sort(), [
    ['english', 'small', 'low'],
    ['grade', 'big', 'medium'],
  ])
  const correction = seen.find((s: { kind: string }) => s.kind === 'english')
  assert.deepEqual(correction.input, { studentAnswer: submission.answer })
  assert.equal(correction.images, 0)
})

test('English rejects non-written items, Italian, blank submissions and revoked consent before sending', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const { exercises } = generate.readContents('b')[module.parts[0].id]
  const submission = {
    action: 'english',
    book: 'b',
    lang: 'en',
    exercise: exercises.find((e) => e.type === 'case')!.id,
    attemptId: 'test',
    answer: 'Original text',
  }
  seen.length = 0
  for (const invalid of [{ lang: 'it' }, { answer: ' ' }, { attemptId: '' }, { exercise: exercises[0].id }])
    assert.equal((await post({ ...submission, ...invalid })).ok, false)
  await post({ action: 'consent', book: 'b', value: false })
  assert.equal((await post(submission)).status, 403)
  assert.equal(seen.length, 0)
})

test('consent withdrawn while looking up models prevents the later answer upload', async (t) => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const fake = globalThis.fetch
  seen.length = 0
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/models')) generate.editPath('b', (path) => ({ ...path, consent: undefined }))
    return fake(input, init)
  })
  const result = await post({
    action: 'english',
    book: 'b',
    lang: 'en',
    exercise: exercise.id,
    attemptId: 'test',
    answer: 'Original text',
  })
  assert.equal(result.ok, false)
  assert.equal(seen.length, 0)
})

test('a language timeout does not block the grade, an independent retry never regrades', async (t) => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
  const submission = {
    book: 'b',
    exercise: exercise.id,
    attemptId: 'independent',
    lang: 'en',
    answer: 'Read-only access until end of day',
  }
  const fake = globalThis.fetch
  seen.length = 0
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/responses') && String(init?.body).includes('[folio:english]'))
      throw new DOMException('Timed out', 'TimeoutError')
    return fake(input, init)
  })
  const [grade, failed] = await Promise.all(
    ['grade', 'english'].map((action) => post({ ...submission, action })),
  )
  assert.equal(verdict(exercise, await grade.json()), 'correct')
  assert.match((await failed.json()).error, /troppo tempo/)
  fetch.mock.restore()
  const retry = await post({ ...submission, action: 'english' })
  assert.equal((await retry.json()).attemptId, 'independent')
  assert.deepEqual(
    seen.map((call: { kind: string }) => call.kind),
    ['grade', 'english'],
  )
})

test('four background jobs leave capacity for both grade and English, a queued abort sends nothing', async (t) => {
  const { infer } = await import('../lib/auth')
  const fake = globalThis.fetch
  let release!: () => void
  const held = new Promise<void>((done) => {
    release = done
  })
  let started = 0
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/responses') && String(init?.body).includes('background')) {
      started++
      await held
    }
    return fake(input, init)
  })
  const background = (signal?: AbortSignal) =>
    infer('[folio:grade]', JSON.stringify({ studentAnswer: 'background' }), { background: true, signal })
  const controller = new AbortController()
  const pending = Array.from({ length: 5 }, () => background())
  const cancelled = background(controller.signal)
  controller.abort()
  await assert.rejects(cancelled, /abort/i)
  try {
    await Promise.all(
      ['grade', 'english'].map((role) =>
        infer('[folio:' + role + ']', JSON.stringify({ studentAnswer: 'interactive' })),
      ),
    )
    assert.equal(started, 4)
    assert.equal(seen.length, 2)
  } finally {
    release()
    await Promise.all(pending)
  }
  assert.equal(started, 5)
  assert.equal(seen.length, 7)
})

for (const later of ['grade', 'english'])
  test('parallel corrections return the original ID independently with ' + later + ' last', async (t) => {
    await generate.makeSkeleton('b', false)
    const [module] = generate.readPath('b').modules
    await generate.makeModule('b', module.id, () => {})
    const exercise = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.type === 'case')!
    const submission = {
      book: 'b',
      exercise: exercise.id,
      attemptId: 'submission-' + later,
      lang: 'en',
      answer: 'Read-only access until end of day',
    }
    let release!: () => void
    const held = new Promise<void>((done) => {
      release = done
    })
    const fake = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/responses') && String(init?.body).includes('[folio:' + later + ']'))
        await held
      return fake(input, init)
    })
    const pending = ['grade', 'english'].map(async (action) => ({
      action,
      reply: await (await post({ ...submission, action })).json(),
    }))
    try {
      const first = await Promise.race(pending)
      assert.notEqual(first.action, later)
      assert.equal(first.reply.attemptId, submission.attemptId)
    } finally {
      release()
    }
    const [grade, english] = await Promise.all(pending)
    assert.equal(grade.reply.attemptId, english.reply.attemptId)
    assert.equal(verdict(exercise, grade.reply), 'correct')
    assert.equal(english.reply.english.clarity, 'understandable')
    assert.equal(grade.reply.english, undefined)
    assert.equal(english.reply.gradable, undefined)
  })

test('each application objective can independently earn explanation and application evidence', async () => {
  await generate.makeSkeleton('b', false)
  const [base] = generate.readPath('b').modules
  const p = base.parts[0]
  const objectives = Array.from({ length: 3 }, (_, i) => ({
    ...p.objectives[0],
    id: 'skill' + i,
    title: 'Tema ' + i,
    apply: true,
  }))
  const module = { ...base, parts: [{ ...p, objectives }] }
  const path = generate.editPath('b', (current) => ({ ...current, modules: [module] }))
  saveCourse(approve(course, path))
  await generate.makeModule('b', module.id, () => {})
  const { exercises } = generate.readContents('b')[p.id]
  for (const objective of objectives) {
    const own = exercises.filter((e) => e.objectiveId === objective.id)
    assert.ok(own.some((e) => e.skill === 'explain'))
    assert.ok(own.some((e) => e.skill === 'apply' && e.purpose === 'core'))
    assert.ok(own.some((e) => e.skill === 'apply' && e.purpose === 'reserve'))
  }
})

test('light polling reports only ready IDs and queue status, excluding drafts, plans and keys', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  rules.dropExercise = 'cloze'
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  const generation = generate.captureGeneration('b', module.id)
  let release!: () => void
  const job = generate.startJob(
    'b',
    { kind: 'module', label: 'Retry', module: module.id, generation },
    () =>
      new Promise<void>((done) => {
        release = done
      }),
  )
  try {
    const response = route.GET(
      new Request(origin + '/api/path?book=b&light=1', { headers: { host: '127.0.0.1:3177' } }),
    )
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.deepEqual(Object.keys(result).sort(), ['jobErrors', 'jobs', 'ready'])
    assert.deepEqual(result.ready, [module.parts[1].id])
    assert.equal(result.jobs[0].generation.lang, generation.lang)
    assert.equal(result.jobs[0].generation.slots, undefined)
    assert.deepEqual(generate.jobsOf('b').jobs[0].generation?.slots, generation.slots)
  } finally {
    release()
    await job
  }
})

for (const action of ['grade', 'english']) {
  for (const change of ['reset', 'renewed consent', 'reset after dispatch']) {
    test(action + ' refuses stale requests after ' + change, async (t) => {
      await generate.makeSkeleton('b', false)
      const [module] = generate.readPath('b').modules
      await generate.makeModule('b', module.id, () => {})
      const exercise = generate
        .readContents('b')
        [module.parts[0].id].exercises.find((e) => e.type === 'case')!
      const fake = globalThis.fetch
      seen.length = 0
      const late = change === 'reset after dispatch'
      t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const result = await fake(input, init)
        if (String(input).endsWith(late ? '/responses' : '/models')) {
          if (change === 'renewed consent') {
            generate.editPath('b', (path) => ({ ...path, consent: undefined }))
            generate.editPath('b', (path) => ({ ...path, consent: '2026-12-24' }))
          } else generate.dropContents(module.parts.map((p) => p.id))
        }
        return result
      })
      const result = await post({
        action,
        book: 'b',
        lang: 'en',
        exercise: exercise.id,
        attemptId: 'test',
        answer: 'Original text',
      })
      assert.equal(result.ok, false)
      assert.equal(seen.length, late ? 1 : 0)
    })
  }
}

for (const fault of [
  'size',
  'stage',
  'duplicate',
  'only single answers',
  'only multiple answers',
  'unbalanced mix',
]) {
  test('only the rejected ten-question test is retried for ' + fault, async () => {
    await generate.makeSkeleton('b', false)
    const [module] = generate.readPath('b').modules
    const p = module.parts[0]
    generate.editPath('b', (path) => ({ ...path, modules: [{ ...module, parts: [p] }] }))
    Object.assign(rules, {
      alter(item: Exercise, slot: Exercise, input: { avoid: string[] }) {
        if (input.avoid.length || slot.choiceCount !== 10 || item.type !== 'choice' || !item.followUps)
          return item
        if (fault === 'size') item.followUps.pop()
        else if (fault === 'stage') item.followUps[0].stage = 'transfer'
        else if (fault === 'duplicate') item.followUps[1].question = item.question.toUpperCase() + ' !!'
        else if (fault === 'unbalanced mix') item.options[1].correct = true
        else
          for (const q of [item, ...item.followUps])
            q.options.forEach((o, i) => {
              o.correct = i === 0 || (fault === 'only multiple answers' && i === 1)
            })
        return item
      },
    })
    await generate.makeModule('b', module.id, () => {})
    const calls = seen.filter((call: { kind: string }) => call.kind === 'exercises')
    assert.equal(calls.length, 2)
    assert.deepEqual(
      calls[1].input.slots.map((slot: Exercise) => slot.choiceCount),
      [10],
    )
    const content = generate.readContents('b')[p.id]
    assert.equal(content.generation?.parts.length, 1)
    assert.equal(content.exercises.filter((e) => e.type === 'choice' && e.followUps?.length === 9).length, 1)
    assert.ok(content.exercises.every((e) => e.purpose !== 'joint' && e.purpose !== 'consolidation'))
  })
}

test('rejects inline follow-ups and excessive model justifications while keeping the rest of the lesson', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  Object.assign(rules, {
    alter(item: Exercise, slot: Exercise) {
      if (slot.purpose === 'inline' && item.type === 'choice')
        item.followUps = (['compare', 'apply'] as const).map((stage) => ({
          stage,
          question: stage,
          options: item.options.map((o) => ({ ...o, text: stage + o.text })),
        }))
      if (item.type === 'choiceJustify') item.model = 'Un primo motivo. Un secondo motivo.'
      return item
    },
  })
  await assert.rejects(
    generate.makeModule('b', module.id, () => {}),
    /essenziali/,
  )
  const [a, b] = module.parts
  assert.deepEqual(Object.keys(generate.readContents('b')), [b.id])
  seen.length = 0
  rules.alter = undefined
  await generate.makeModule('b', module.id, () => {})
  assert.equal(seen.length, 1)
  assert.deepEqual(
    seen[0].input.slots.map((s: Exercise) => s.type),
    ['choice', 'choiceJustify'],
  )
})

test('queued version 2 slots still produce the original single questions in their original order', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const old = generate.captureGeneration('b', module.id)
  old.version = 2
  for (const slot of Object.values(old.slots!).flat()) delete slot.choiceCount
  generate.editPath('b', (path) => ({ ...path, modules: [{ ...module, generation: old }] }))
  assert.deepEqual(generate.captureGeneration('b', module.id), old)
  await generate.makeModule('b', module.id, () => {})
  for (const [part, content] of Object.entries(generate.readContents('b'))) {
    assert.equal(content.generation?.version, 2)
    assert.deepEqual(
      content.exercises.map((e) => e.id),
      old.slots![part].map((s) => s.id),
    )
    assert.ok(content.exercises.every((e) => e.type !== 'choice' || !e.followUps))
  }
})

test('adding tests to a published v3 module preserves old answers, passages and exercise keys', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const [a, b] = module.parts
  const old = generate.captureGeneration('b', module.id)
  old.version = 3
  const inline = old.slots![a.id][0]
  old.slots![b.id].unshift({
    ...inline,
    id: 'old-b',
    objectiveId: b.objectives[0].id,
    refs: b.objectives[0].refs,
  })
  for (const slot of Object.values(old.slots!).flat())
    if (slot.purpose === 'inline' || slot.choiceCount === 10) {
      slot.choiceCount = 3
      slot.seconds = 90
    }
  const path = generate.editPath('b', (path) => ({ ...path, modules: [{ ...module, generation: old }] }))
  const approved = approve(course, path)
  saveCourse(approved)
  // Give the old provider a different scenario from the new one.
  Object.assign(rules, {
    alter(item: Exercise) {
      if (item.type !== 'choice') return item
      return {
        ...item,
        question: 'Archivio · ' + item.question,
        options: item.options.map((o) => ({ ...o, text: 'Archivio · ' + o.text })),
      }
    },
  })
  await generate.makeModule('b', module.id, () => {})
  const original = generate.readContents('b')
  const previous = {
    id: 'past',
    objectiveId: inline.objectiveId,
    exerciseId: inline.id,
    response: { selected: [1], moreSelected: [[0], [2]] },
  } as Attempt
  saveCourse({ ...approved, attempts: [previous] })
  rules.alter = undefined
  seen.length = 0
  rules.failExercisesFor = 'Defense in depth'
  await assert.rejects(generate.addPracticeTests('b', module.id))
  assert.ok(
    seen.some((call: { input: { slots: { objective: string }[] } }) =>
      call.input.slots.some((s) => s.objective === rules.failExercisesFor),
    ),
  )
  assert.deepEqual(generate.readContents('b'), original)
  rules.failExercisesFor = ''
  await generate.addPracticeTests('b', module.id)
  assert.ok(seen.every((call: { kind: string }) => call.kind === 'exercises'))
  const saved = generate.readContents('b')
  const active = scopedContents(approved, saved)
  assert.deepEqual(generate.courseOf('b').attempts, [previous])
  assert.deepEqual(generate.readPath('b').modules[0].generation, old)
  const plan = buildPlan([a.id, b.id], 90, active, [])
  assert.equal(plan.filter((s) => s.phase === 'inline').length, 1)
  for (const { id } of module.parts) {
    const before = original[id]
    assert.deepEqual(saved[id].lesson.blocks.slice(0, before.lesson.blocks.length), before.lesson.blocks)
    assert.deepEqual(saved[id].exercises.slice(0, before.exercises.length), before.exercises)
    assert.ok(!active[id].exercises.some((e) => e.quick && !e.supplement))
    const test = active[id].exercises.find((e) => e.choiceCount === 10)!
    assert.ok(plan.some((s) => s.phase === 'practice' && s.exerciseId === test.id))
    for (const e of before.exercises.filter((e) => e.purpose === 'core'))
      assert.ok(plan.some((s) => s.exerciseId === e.id))
  }
  seen.length = 0
  await generate.addPracticeTests('b', module.id)
  assert.equal(seen.length, 0)
  assert.deepEqual(generate.readContents('b'), saved)
})

test('a change of depth or a report only replaces missing practice and undo restores the originals', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [module] = path.modules
  const [a, b] = module.parts
  const approved = approve(course, path)
  saveCourse(approved)
  await generate.makeModule('b', module.id, () => {})
  const original = generate.readContents('b')
  const simple = changeScope(approved, original, a, { depth: 'concept', excluded: [], required: '' })
  saveCourse(simple)
  assert.equal(missingObjectives(simple, a, scopedContents(simple, original)).length, 1)
  let prefix = 'Esempio · '
  Object.assign(rules, {
    alter(item: Exercise) {
      if (item.type === 'choice')
        for (const q of [item, ...(item.followUps ?? [])]) {
          q.question = prefix + q.question
          q.options = q.options.map((o) => ({ ...o, text: prefix + o.text }))
        }
      return item
    },
  })
  seen.length = 0
  await generate.addPracticeTests('b', module.id)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].input.slots.length, 2)
  const saved = generate.readContents('b')
  assert.deepEqual(saved[b.id], original[b.id])
  const active = scopedContents(simple, saved)
  const quiz = active[a.id].exercises.find((e) => e.choiceCount === 10)!
  assert.equal(quiz.depth, 'concept')
  assert.equal(active[a.id].exercises.filter((e) => e.quick).length, 1)
  assert.deepEqual(missingObjectives(simple, a, active), [])
  assert.deepEqual(scopedContents(undoScope(simple), saved)[a.id].exercises, original[a.id].exercises)

  const reported = reportError(simple, quiz, 'Errore')
  saveCourse(reported)
  prefix = 'Altro caso · '
  seen.length = 0
  await generate.addPracticeTests('b', module.id)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].input.slots.length, 1)
  assert.equal(seen[0].input.slots[0].choiceCount, 10)
  const replaced = generate.readContents('b')
  const current = scopedContents(reported, replaced)[a.id].exercises
  assert.equal(current.filter((e) => e.choiceCount === 10).length, 1)
  assert.ok(!current.some((e) => e.id === quiz.id))
  assert.deepEqual(scopedContents(undoScope(reported), replaced)[a.id].exercises, active[a.id].exercises)
})

test('repair fills four missing objectives in one call, keeping the lesson, answers and undo intact', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  const [a, b] = module.parts
  b.objectives = Array.from({ length: 4 }, (_, i) => ({
    ...b.objectives[0],
    id: 'target' + i,
    title: 'Tema ' + i,
  }))
  const path = generate.editPath('b', (p) => ({ ...p, modules: [module] }))
  const approved = approve(course, path)
  saveCourse(approved)
  await generate.makeModule('b', module.id, () => {})
  const original = generate.readContents('b')
  const previous = { id: 'previous', exerciseId: original[b.id].exercises[0].id } as Attempt
  const updated = changeScope({ ...approved, attempts: [previous] }, original, b, {
    depth: 'advanced',
    excluded: [],
    required: '',
  })
  saveCourse(updated)
  const before = scopedContents(updated, original)
  assert.equal(before[b.id].exercises.length, 0)
  const place = startPlace(
    { id: 'study', kind: 'study', parts: [b.id], exercises: [], step: 0, seconds: 0 },
    before,
    updated,
    50,
  )
  assert.deepEqual(
    place.plan!.map((s) => s.phase),
    ['read', 'pending', 'pending', 'pending', 'pending'],
  )
  const full = buildPlan([a.id, b.id], 90, before, [])
  assert.equal(full.filter((s) => s.phase === 'pending').length, 4)
  seen.length = 0
  await generate.repairPractice('b', module.id)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].kind, 'exercises')
  const slots = seen[0].input.slots
  assert.equal(slots.length, 4)
  assert.equal(slots.filter((s: Exercise) => s.choiceCount === 10).length, 1)
  assert.equal(new Set(slots.map((s: Exercise) => s.objectiveId)).size, 4)
  const saved = generate.readContents('b')
  assert.deepEqual(saved[a.id], original[a.id])
  assert.deepEqual(saved[b.id].lesson.blocks, original[b.id].lesson.blocks)
  assert.deepEqual(saved[b.id].exercises.slice(0, -4), original[b.id].exercises)
  assert.deepEqual(generate.courseOf('b').attempts, [previous])
  const active = scopedContents(updated, saved)
  assert.equal(practiceGaps(updated, b, false, saved, active), undefined)
  assert.deepEqual(active[b.id].pendingObjectives, [])
  assert.equal(active[b.id].exercises.length, 4)
  assert.ok(active[b.id].exercises.every((e) => e.depth === 'advanced' && e.skill === 'apply'))
  const resumed = reconcilePlan(updated, { ...place, step: 2, seconds: 23 }, saved)
  assert.equal(visibleSteps(resumed.plan!)[resumed.step].objectiveId, place.plan![2].objectiveId)
  assert.equal(resumed.seconds, 23)
  assert.equal(resumed.plan!.filter((s) => s.phase === 'practice').length, 4)
  await generate.repairPractice('b', module.id)
  assert.equal(seen.length, 1)
  assert.deepEqual(scopedContents(undoScope(updated), saved)[b.id].exercises, original[b.id].exercises)
})

test('repair preserves accepted checks on failure and asks only for the missing skill on retry', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [module] = path.modules
  const [a, b] = module.parts
  const approved = approve(course, path)
  saveCourse(approved)
  await generate.makeModule('b', module.id, () => {})
  const original = generate.readContents('b')
  const advanced = changeScope(approved, original, a, { depth: 'advanced', excluded: [], required: '' })
  saveCourse(advanced)
  seen.length = 0
  Object.assign(rules, { alter: (item: Exercise, s: Exercise) => (s.skill === 'apply' ? null : item) })
  await assert.rejects(generate.repairPractice('b', module.id), /essenziali/)
  const partial = generate.readContents('b')
  const active = scopedContents(advanced, partial)
  assert.deepEqual(
    active[a.id].exercises.map((e) => e.choiceCount),
    [undefined, 10],
  )
  assert.equal(active[a.id].pendingObjectives?.length, 1)
  assert.deepEqual(partial[b.id], original[b.id])
  rules.alter = undefined
  seen.length = 0
  await generate.repairPractice('b', module.id)
  assert.equal(seen.length, 1)
  assert.deepEqual(
    seen[0].input.slots.map((s: Exercise) => s.skill),
    ['apply'],
  )
  const saved = generate.readContents('b')
  assert.deepEqual(saved[a.id].exercises.slice(0, -1), partial[a.id].exercises)
  assert.equal(practiceGaps(advanced, a, true, saved, scopedContents(advanced, saved)), undefined)
})

test('repair needs consent, ignores unpublished parts and cannot publish across a depth change', async () => {
  await generate.makeSkeleton('b', false)
  const path = generate.readPath('b')
  const [module] = path.modules
  const [a] = module.parts
  const approved = approve(course, path)
  saveCourse(approved)
  seen.length = 0
  await generate.repairPractice('b', module.id)
  assert.equal(seen.length, 0)
  assert.equal((await post({ action: 'repair', book: 'b', modules: [module.id, 'absent'] })).status, 400)
  assert.deepEqual(generate.jobsOf('b').jobs, [])
  await generate.makeModule('b', module.id, () => {})
  const original = generate.readContents('b')
  saveCourse(changeScope(approved, original, a, { depth: 'concept', excluded: [], required: '' }))
  Object.assign(rules, {
    alter(item: Exercise) {
      saveCourse(approved)
      return item
    },
  })
  await assert.rejects(generate.repairPractice('b', module.id), /profondità/)
  assert.deepEqual(generate.readContents('b'), original)
  generate.editPath('b', (p) => ({ ...p, consent: undefined }))
  assert.equal((await post({ action: 'repair', book: 'b', modules: [module.id] })).status, 403)
})

test('a chat about a justified choice can explain a visible correction without the model answer', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const choice = generate
    .readContents('b')
    [module.parts[0].id].exercises.find((e) => e.type === 'choiceJustify')!
  const ask = (result: 'incorrect' | 'ungraded') =>
    generate.clarifyAnswer('b', choice, {
      question: 'Perché serve solo la lettura?',
      studentAnswer: 'Modifica del registro',
      history: [],
      result,
      revealed: false,
    })
  await ask('incorrect')
  const correction = seen.at(-1).input.exercise
  assert.deepEqual(
    correction.visibleChoice,
    choice.options.find((o) => o.correct),
  )
  assert.equal(correction.explanation, choice.explanation)
  assert.equal(correction.solution, undefined)
  await ask('ungraded')
  const ungraded = seen.at(-1).input.exercise
  assert.equal(ungraded.visibleChoice, undefined)
  assert.equal(ungraded.explanation, undefined)
})

test('a set clarification includes the other questions but keeps every key behind reveal', async () => {
  await generate.makeSkeleton('b', false)
  const [module] = generate.readPath('b').modules
  await generate.makeModule('b', module.id, () => {})
  const choice = generate.readContents('b')[module.parts[0].id].exercises.find((e) => e.choiceCount === 10)!
  if (choice.type !== 'choice' || !choice.followUps) assert.fail('Expected a progressive set')
  const ask = (revealed: boolean) =>
    generate.clarifyAnswer('b', choice, {
      question: 'Spiega la seconda',
      studentAnswer: 'Una risposta',
      result: 'partial',
      history: [],
      revealed,
    })
  await ask(false)
  const hidden = seen.at(-1).input.exercise
  assert.deepEqual(
    hidden.followUps,
    choice.followUps.map((q) => ({ question: q.question, options: q.options.map((o) => o.text) })),
  )
  assert.equal(hidden.solution, undefined)
  assert.doesNotMatch(JSON.stringify(hidden), /"why"|"correct"|"solution"/)
  await ask(true)
  assert.deepEqual(seen.at(-1).input.exercise.followUps[0].solution, choice.followUps[0].options)
})

test('recovery sends only missing pages, appends the new material and keeps the original module and its contents', async () => {
  await generate.makeSkeleton('b', false)
  const [m] = generate.readPath('b').modules
  await generate.makeModule('b', m.id, () => {})
  const before = generate.readPath('b')
  const contents = generate.readContents('b')
  await generate.makeSkeleton('b', true, true)
  const path = generate.readPath('b')
  assert.deepEqual(
    seen.at(-1)!.input.sources.flatMap((s: { pages: { id: string }[] }) => s.pages.map((p) => p.id)),
    ['S1:4'],
  )
  assert.deepEqual(path.modules[0], before.modules[0])
  assert.deepEqual(path.modules[1].parts[0].objectives[0].refs, [{ sourceId: 'slides', page: 4 }])
  assert.deepEqual(path.covered, before.covered)
  assert.deepEqual(path.skipped, [before.skipped[0]])
  assert.deepEqual(generate.readContents('b'), contents)
  await assert.rejects(generate.makeSkeleton('b', true, true), /nuovi materiali/)
  await assert.rejects(generate.makeSkeleton('b', false, true), /solo aggiungere/)
})

test('unassigned administrative pages can be explained without generating empty modules', async () => {
  const edited = structuredClone(course)
  edited.sources[0].pages[3].text = 'Copyright notice'
  local
    .database()
    .prepare('UPDATE state SET data=?')
    .run(JSON.stringify({ current: 'b', books: [{ id: 'b', course: edited }] }))
  await generate.makeSkeleton('b', false)
  const before = generate.readPath('b')
  await generate.makeSkeleton('b', true, true)
  const after = generate.readPath('b')
  assert.deepEqual(after.modules, before.modules)
  assert.deepEqual(
    after.skipped.map((s) => s.reason),
    ['Copyright', 'Copyright'],
  )
})

test('an older outline editor cannot delete a new module, duplicate IDs, overwrite a rename or restart the course', async () => {
  await generate.makeSkeleton('b', false)
  const first = generate.readPath('b')
  const modules = first.modules.map(({ id, title }) => ({ id, title, lecture: 'New lecture' }))
  const edit = { book: 'b', action: 'edit', before: outlineKey(first), modules }
  assert.equal((await post({ ...edit, modules: [modules[0], modules[0]] })).status, 400)
  assert.equal((await post({ ...edit, modules: [{ ...modules[0], id: 'unknown' }] })).status, 400)
  assert.equal((await post(edit)).status, 200)
  assert.equal((await post(edit)).status, 409)
  const changed = generate.readPath('b')
  const stale = { ...edit, before: outlineKey(changed) }
  await generate.makeSkeleton('b', true, true)
  const next = generate.readPath('b')
  assert.equal(next.modules.length, 2)
  await generate.makeModule('b', next.modules[0].id, () => {})
  const contents = generate.readContents('b')
  assert.equal((await post(stale)).status, 409)
  await assert.rejects(generate.makeSkeleton('b', false), /esiste già/)
  assert.equal(generate.readPath('b').modules.length, 2)
  assert.deepEqual(generate.readContents('b'), contents)
})

for (const missing of ['example', 'explanation']) {
  test(
    'an applied objective without an essential ' + missing + ' cannot pass on the optional example alone',
    async () => {
      await generate.makeSkeleton('b', false)
      const [module] = generate.readPath('b').modules
      rules.omitLesson = missing
      await assert.rejects(
        generate.makeModule('b', module.id, () => {}),
        /contenuto non valido/,
      )
      assert.deepEqual(generate.readContents('b'), {})
      assert.equal(
        seen.some((c: { kind: string }) => c.kind === 'exercises'),
        false,
      )
      rules.omitLesson = ''
      await generate.makeModule('b', module.id, () => {})
      assert.equal(Object.keys(generate.readContents('b')).length, 2)
    },
  )
}
