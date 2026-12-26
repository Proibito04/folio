import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, install, seen } from './fake-openai.mjs'
import { anchorAt, lessonPassages, type Passage } from '../lib/annotations'
import { assistanceFor, recordHelp } from '../lib/selection'
import { changeScope, effectiveScope } from '../lib/scope'
import { reserveBody, type LessonContent } from '../lib/path-schema'
import { autoGrade, type PathPart } from '../lib/path'
import { quickView } from '../lib/choices'
import { quickPlace, reviewPlace } from '../lib/review'
import type { Notebook } from '../lib/types'

const data = mkdtempSync(join(tmpdir(), 'folio-selection-test-'))
const previousFetch = globalThis.fetch
const previousData = process.env.FOLIO_DATA
const origin = 'http://127.0.0.1:3177'
const headers = { host: '127.0.0.1:3177', origin, 'content-type': 'application/json' }
let generate: typeof import('../lib/generate')
let local: typeof import('../lib/local')
let route: typeof import('../app/api/selection/route')

const ref = { sourceId: 'src', page: 2 }
const text = 'These permissions expire at midnight.'
const source: Passage = { key: 'source', label: 'Notes', text, location: { surface: 'source', ...ref } }
const anchor = anchorAt(source, 6, 17)
const body = { book: 'a', anchor, question: 'Fammi un esempio' }
const part: PathPart = {
  id: 'p',
  title: 'Access',
  objectives: [{ id: 'o', title: 'Access', description: 'Access', refs: [ref], apply: false }],
}
const lesson: LessonContent = {
  blocks: [
    { type: 'text', text: 'Solo i permessi necessari.', objectiveId: 'o', refs: [ref] },
    { type: 'definition', term: 'Principio', text: 'Un esempio per estate.' },
    { type: 'pitfall', text: 'Unrelated material' },
  ],
  summary: ['Summary'],
  practice: [],
}
const book: Notebook = {
  id: 'a',
  course: {
    name: 'A',
    examDate: '2027-01-30',
    minutes: 30,
    format: '',
    objectives: [],
    attempts: [],
    annotations: [{ id: 'local', anchor, note: 'DO NOT SEND', label: 'Slides', colour: 'rose' }],
    sources: [
      {
        id: 'src',
        kind: 'notes',
        name: 'Slides',
        fingerprint: 'f',
        questions: [],
        pages: [
          { number: 1, text: 'Unrelated page' },
          { number: 2, text, details: 'Private details' },
        ],
      },
      {
        id: 'exam',
        kind: 'exam',
        name: 'Mock',
        heldOut: true,
        fingerprint: 'e',
        questions: [],
        pages: [{ number: 2, text: 'Question reserved for the mock exam.' }],
      },
    ],
  },
}
function write(value: Notebook = book, current = 'a') {
  const db = local.database()
  db.prepare('INSERT OR REPLACE INTO state VALUES(1,1,?)').run(
    JSON.stringify({
      current,
      books: [value, { id: 'b', course: { ...book.course, name: 'Other course' } }],
    }),
  )
}
const post = (input: unknown = body, site = origin) =>
  route.POST(
    new Request(origin + '/api/selection', {
      method: 'POST',
      headers: { ...headers, origin: site },
      body: JSON.stringify(input),
    }),
  )
before(async () => {
  process.env.FOLIO_DATA = data
  connect(data)
  install()
  local = await import('../lib/local')
  generate = await import('../lib/generate')
  route = await import('../app/api/selection/route')
})
after(() => {
  globalThis.fetch = previousFetch
  if (previousData === undefined) delete process.env.FOLIO_DATA
  else process.env.FOLIO_DATA = previousData
  rmSync(data, { recursive: true, force: true })
})
beforeEach(() => {
  seen.length = 0
  write()
  generate.editPath('a', (p) => ({
    ...p,
    consent: 'granted',
    models: { selection: 'small' },
    efforts: { selection: 'medium' },
    modules: [{ id: 'm', goal: '', title: 'Module', parts: [part] }],
  }))
  local
    .database()
    .prepare('INSERT OR REPLACE INTO contents VALUES(?,?,?)')
    .run(
      'p',
      'a',
      JSON.stringify({
        lesson,
        images: 0,
        exercises: [{ id: 'q', quick: true, objectiveId: 'o', refs: [ref], model: 'SECRET GRADING KEY' }],
      }),
    )
})

test('selected model gets only the quote, bounded page and explicit conversation', async () => {
  const response = await post()
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).ref, ref)
  assert.match(seen[0].instructions, /general knowledge/i)
  assert.match(seen[0].instructions, /In generale,/)
  assert.doesNotMatch(seen[0].instructions, /Usa solo il testo fornito|give only a hint/i)
  assert.deepEqual(
    seen.map(({ kind, model, effort, images, repair, input }) => ({
      kind,
      model,
      effort,
      images,
      repair,
      input,
    })),
    [
      {
        kind: 'selection',
        model: 'small',
        effort: 'medium',
        images: 0,
        repair: false,
        input: {
          quote: 'permissions',
          page: text,
          pageOrigin: 'selection',
          question: body.question,
          history: [],
          hintOnly: false,
        },
      },
    ],
  )
  const long = 'Unrelated header' + ' '.repeat(6100) + text + ' '.repeat(6500) + 'Unrelated footer'
  const value = structuredClone(book)
  value.course.sources[0].pages[1].text = long
  write(value)
  const offset = long.indexOf(text)
  const quote = anchorAt({ ...source, text: long }, offset, offset + text.length)
  assert.equal((await post({ ...body, anchor: quote })).status, 200)
  assert.equal(seen[1].input.page.length, 6000)
  assert.ok(seen[1].input.page.includes(text))
  assert.ok(!seen[1].input.page.includes('Unrelated'))
})

test('denied origin or consent, wrong course, stale anchor, held-out page and injected context send nothing', async () => {
  assert.equal((await post(body, 'https://elsewhere.invalid')).status, 403)
  assert.equal((await post({ ...body, context: 'forged' })).status, 400)
  assert.equal((await post({ ...body, anchor: { ...anchor, quote: 'PERMISSIONS' } })).status, 409)
  assert.equal((await post({ ...body, anchor: { ...anchor, revision: 'old' } })).status, 409)
  // Even a perfectly matching anchor may refer to a held-out page or its restored copy.
  const duplicate = structuredClone(book)
  duplicate.course.sources[1].pages[0].text = text
  write(duplicate)
  assert.equal(
    (await post({ ...body, anchor: { ...anchor, location: { ...source.location, sourceId: 'exam' } } }))
      .status,
    409,
  )
  assert.equal((await post()).status, 409)
  assert.equal(
    (await post({ ...body, anchor: anchorAt(lessonPassages(part, lesson)[0], 7, 15) })).status,
    409,
  )
  const copy = structuredClone(book)
  copy.course.sources[1].fingerprint = copy.course.sources[0].fingerprint
  write(copy)
  assert.equal((await post()).status, 409)
  assert.equal(
    (await post({ ...body, anchor: anchorAt(lessonPassages(part, lesson)[0], 7, 15) })).status,
    409,
  )
  write({ ...book, mock: { sourceId: 'exam', start: 0, end: 1, answers: [] } })
  assert.equal((await post()).status, 409)
  write(book, 'b')
  assert.equal((await post()).status, 409)
  write()
  generate.editPath('a', (p) => ({ ...p, consent: undefined }))
  assert.equal((await post()).status, 403)
  assert.equal(seen.length, 0)
})

test('course switch during the catalogue lookup cancels the send', async () => {
  const fake = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/models')) write(book, 'b')
    return fake(input, init)
  }
  try {
    assert.equal((await post()).status, 409)
    assert.equal(seen.length, 0)
  } finally {
    globalThis.fetch = fake
  }
})

test('approved lesson block gives only a hint, credits no answer and points to its verified page', async () => {
  const live: Notebook = {
    ...book,
    place: {
      id: 'r',
      kind: 'study',
      parts: ['p'],
      step: 0,
      seconds: 0,
      exercises: [],
      inputs: { q: { draft: 'PRIVATE DRAFT' } },
      plan: [
        { id: 'read:p', phase: 'read', part: 'p', seconds: 120, required: true },
        {
          id: 'q',
          phase: 'inline',
          exerciseId: 'q',
          part: 'p',
          objectiveId: 'o',
          seconds: 60,
          required: true,
        },
      ],
    },
  }
  write(live)
  const quoted = anchorAt(lessonPassages(part, lesson)[0], 7, 15)
  assert.equal((await post({ ...body, anchor: quoted, ref: { sourceId: 'src', page: 1 } })).status, 409)
  assert.equal((await post({ ...body, anchor: quoted, ref: { sourceId: 'exam', page: 2 } })).status, 409)
  assert.equal(seen.length, 0)
  const response = await post({ ...body, anchor: quoted })
  const result = await response.json()
  assert.deepEqual(result.ref, ref)
  assert.deepEqual(result.help, { place: 'r', exercises: ['q'] })
  assert.deepEqual(recordHelp(live, result.help), {
    place: { ...live.place, inputs: { q: { draft: 'PRIVATE DRAFT', consulted: true } } },
  })
  assert.equal(recordHelp(book, result.help), undefined)
  assert.match(seen[0].instructions, /give only a hint/i)
  assert.deepEqual(seen[0].input, {
    block: 'Solo i permessi necessari.',
    quote: 'permessi',
    page: text,
    pageOrigin: 'block',
    question: body.question,
    history: [],
    hintOnly: true,
  })
})

test('a legacy block uses no source by default and labels an optional part page accurately', async () => {
  const quoted = anchorAt(lessonPassages(part, lesson)[1], 0, 9)
  const response = await post({ ...body, anchor: quoted })
  assert.equal((await response.json()).ref, undefined)
  assert.equal(seen[0].input.page, undefined)
  assert.equal((await post({ ...body, anchor: quoted, ref })).status, 200)
  assert.equal(seen[1].input.pageOrigin, 'part')
  assert.equal(seen[1].input.page, text)
})

function guidedBook() {
  const value = structuredClone(book)
  value.course.objectives = [
    { ...part.objectives[0], guided: true, chapter: 'm', minutes: 20, prerequisites: [] },
  ]
  value.course.guided = true
  return value
}

test('lesson help includes only the explicitly scoped, verified objective and rechecks changes', async () => {
  const value = guidedBook()
  const blocks = lessonPassages(part, lesson)
  const lessonRequest = { ...body, anchor: anchorAt(blocks[0], 7, 15) }
  const preference = { depth: 'exam' as const, excluded: ['codes' as const], required: 'Explain access' }
  value.course = changeScope(value.course, {}, part, preference)
  write(value)
  assert.equal((await post(lessonRequest)).status, 200)
  assert.equal(seen[0].input.scope, undefined)
  value.course = changeScope(value.course, {}, part.objectives[0], preference, 'private-flag')
  write(value)
  assert.equal((await post(lessonRequest)).status, 200)
  assert.deepEqual(seen[1].input.scope, effectiveScope(value.course, 'o'))
  assert.ok(!JSON.stringify(seen[1].input).includes('private-flag'))
  assert.equal((await post()).status, 200)
  assert.equal(seen[2].input.scope, undefined)
  assert.equal((await post({ ...body, anchor: anchorAt(blocks[1], 0, 9), ref })).status, 200)
  assert.equal(seen[3].input.scope, undefined)

  const fake = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/models')) {
      value.course = changeScope(value.course, {}, part.objectives[0], { ...preference, depth: 'concept' })
      write(value)
    }
    return fake(input, init)
  }
  try {
    assert.equal((await post(lessonRequest)).status, 409)
    assert.equal(seen.length, 4)
  } finally {
    globalThis.fetch = fake
  }
})

test('discard revokes the exact proposal, preserving a new deduplicated offer across late requests', async () => {
  write(guidedBook())
  const target = { book: 'a', objectiveId: 'o', anchor }
  const request = { ...target, action: 'propose' }
  const first = (await (await post(request)).json()).proposal.id
  const discard = { ...target, action: 'discard', proposal: first }
  assert.deepEqual(await (await post(discard)).json(), { discarded: true })
  assert.equal((await post({ ...discard, action: 'approve' })).status, 400)
  assert.equal(seen.length, 1)
  const [next, duplicate] = await Promise.all([post(request), post(request)])
  const second = (await next.json()).proposal.id
  assert.notEqual(first, second)
  assert.equal(second, (await duplicate.json()).proposal.id)
  assert.equal((await post(discard)).status, 200)
  assert.equal((await post({ ...discard, action: 'approve' })).status, 400)
  assert.equal(generate.readContents('a').p.exercises.length, 1)
  assert.equal((await post({ ...target, action: 'approve', proposal: second })).status, 200)
  assert.equal(generate.readContents('a').p.exercises.length, 2)
  assert.equal(seen.length, 2)
})

test('opt-in reserve is deduplicated and approved once, with its source and scope checked again', async () => {
  const value = guidedBook()
  write(value)
  const target = { book: 'a', objectiveId: 'o', anchor }
  const create = { ...target, action: 'propose' }
  assert.equal((await post({ ...create, objectiveId: 'unknown' })).status, 400)
  assert.equal(seen.length, 0)
  const before = generate.readContents('a').p
  const responses = await Promise.all([post(create), post(create)])
  const first = await responses[0].json()
  assert.equal(responses[0].status, 200, JSON.stringify(first))
  assert.deepEqual(first, await responses[1].json())
  assert.equal(seen.length, 1)
  assert.equal(seen[0].kind, 'interrogate')
  assert.equal(seen[0].model, 'small')
  assert.equal(seen[0].input.quote, 'permissions')
  assert.deepEqual(seen[0].input.stages, ['recognise', 'compare', 'apply'])
  assert.equal(first.proposal.stage, 'recognise')
  assert.equal(first.proposal.options.length, 3)
  assert.equal(first.proposal.followUps.length, 2)
  for (const q of [first.proposal, ...first.proposal.followUps]) {
    assert.equal(q.options.length, 3)
    assert.ok(q.options.every((text: unknown) => typeof text === 'string'))
  }
  assert.equal(JSON.stringify(first).includes('correct'), false)
  assert.doesNotMatch(JSON.stringify(first), /"(why|hint|knowledge|explanation)":/)
  assert.deepEqual(generate.readContents('a').p, before)
  const approve = { ...target, action: 'approve', proposal: first.proposal.id }
  assert.equal((await post({ ...approve, options: [] })).status, 400)
  assert.equal((await post({ ...approve, proposal: 'xyz' })).status, 400)
  value.course = changeScope(value.course, {}, part.objectives[0], {
    depth: 'concept',
    excluded: [],
    required: '',
  })
  write(value)
  assert.equal((await post(approve)).status, 400)
  assert.deepEqual(generate.readContents('a').p, before)
  const second = await (await post(create)).json()
  assert.equal(seen[1].input.scope.depth, 'concept')
  assert.equal(seen[1].input.skill, 'explain')
  const again = { ...approve, proposal: second.proposal.id }
  const results = await Promise.all([post(again), post(again)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400])
  assert.equal(seen.length, 2)
  const after = generate.readContents('a').p
  assert.deepEqual(after.lesson, before.lesson)
  assert.equal(after.exercises.length, before.exercises.length + 1)
  const exercise = after.exercises.at(-1)!
  assert.equal(exercise.type, 'choice')
  assert.equal(exercise.previewed, true)
  assert.equal(exercise.purpose, 'reserve')
  assert.equal(exercise.required, false)
  assert.equal(exercise.depth, 'concept')
  assert.equal(exercise.seconds, 60)
  assert.equal(exercise.choiceCount, 3)
  assert.ok(exercise.followUps)
  assert.deepEqual(
    exercise.followUps.map((q) => q.stage),
    ['compare', 'apply'],
  )
  assert.deepEqual(
    exercise.followUps.map(({ stage, question, options }) => ({
      stage,
      question,
      options: options.map((o) => o.text),
    })),
    second.proposal.followUps,
  )
  const [compare, apply] = exercise.followUps
  for (const followUps of [
    [compare],
    [apply, compare],
    [{ ...compare, question: 'Choose option A.' }, apply],
    [{ ...compare, options: compare.options.map((o, i) => ({ ...o, correct: i !== 0 })) }, apply],
  ])
    assert.equal(reserveBody.safeParse({ ...exercise, followUps }).success, false)
  assert.deepEqual(exercise.refs, [ref])
  assert.deepEqual(
    exercise.options.map((o) => o.text),
    second.proposal.options,
  )
  assert.equal(generate.courseOf('a').attempts.length, 0)
})

test('one approved exercise supplies the full review and an independently graded quick check', async () => {
  const { course } = guidedBook()
  course.attempts.push({
    id: 'answered',
    sessionId: 'earlier',
    day: '2026-03-28',
    objectiveId: 'o',
    exerciseId: 'previous',
    origin: 'practice',
    skill: 'explain',
    assisted: false,
    result: 'incorrect',
    question: 'Which permissions?',
    answer: 'All',
    feedback: 'Use only necessary permissions.',
    seconds: 45,
  })
  write({ id: 'a', course })
  const target = { book: 'a', objectiveId: 'o', anchor }
  const { proposal } = await (await post({ ...target, action: 'propose' })).json()
  assert.equal((await post({ ...target, action: 'approve', proposal: proposal.id })).status, 200)
  const item = generate.readContents('a').p.exercises.at(-1)!
  assert.equal(item.type, 'choice')
  assert.ok(item.followUps)
  const contents = { p: { lesson, images: 0, exercises: [item] } }
  const date = '2026-03-29'
  const place = reviewPlace(course, contents, date, 5)!
  assert.deepEqual(place.exercises, [item.id])
  assert.deepEqual(quickPlace(course, contents, date, 'o')?.exercises, [item.id])
  const selected = [item.options.findIndex((o) => o.correct)]
  const moreSelected = item.followUps.map((q) => [q.options.findIndex((o) => o.correct)])
  assert.equal(autoGrade(quickView(item), { selected }).result, 'correct')
  assert.equal(autoGrade(item, { selected }).result, 'partial')
  assert.equal(autoGrade(item, { selected, moreSelected }).result, 'correct')
  assert.equal(seen.length, 1)

  const reviewing = { id: 'a', course, place }
  const help = { place: place.id, exercises: [item.id] }
  assert.deepEqual(assistanceFor(reviewing, contents, anchor), help)
  course.attempts.push({
    ...course.attempts[0],
    id: 'submitted',
    sessionId: place.id,
    exerciseId: item.id,
    result: 'partial',
  })
  assert.equal(assistanceFor(reviewing, contents, anchor), undefined)
  place.inputs = { [item.id]: { retryStarted: 0 } }
  assert.deepEqual(assistanceFor(reviewing, contents, anchor), help)
})
