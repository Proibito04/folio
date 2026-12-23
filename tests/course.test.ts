import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import type { Course, Workspace } from '../lib/types'

const data = mkdtempSync(join(tmpdir(), 'folio-course-test-'))
const previousData = process.env.FOLIO_DATA
const origin = 'http://127.0.0.1:3177'
let generate: typeof import('../lib/generate')
let db: ReturnType<typeof import('../lib/local').database>
let route: typeof import('../app/api/course/route')
let state: typeof import('../app/api/state/route')

const course = (source: string): Course => ({
  name: 'Course ' + source,
  examDate: '2027-01-15',
  minutes: 120,
  format: 'Written exam',
  guided: true,
  objectives: [{ id: 'o', title: 'Old', chapter: 'Old', minutes: 5, refs: [], prerequisites: [] }],
  attempts: [
    {
      id: 'a',
      sessionId: 's',
      objectiveId: 'o',
      day: '2026-12-22',
      skill: 'explain',
      question: 'q',
      answer: 'a',
      feedback: '',
      result: 'incorrect',
      assisted: false,
      seconds: 5,
    },
  ],
  sources: [
    {
      id: source,
      name: 'Slides',
      kind: 'notes',
      fingerprint: source,
      questions: [],
      pages: [{ number: 1, text: 'Text' }],
    },
  ],
})
const post = (body: unknown, api: 'course' | 'state' = 'course') =>
  (api === 'course' ? route : state).POST(
    new Request(origin + '/api/' + api, {
      method: 'POST',
      headers: { host: '127.0.0.1:3177', origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
const saved = (): Workspace =>
  JSON.parse(db.prepare('SELECT data FROM state WHERE id=1').get()!.data as string)
const count = (table: string) => db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n

before(async () => {
  process.env.FOLIO_DATA = data
  db = (await import('../lib/local')).database()
  generate = await import('../lib/generate')
  route = await import('../app/api/course/route')
  state = await import('../app/api/state/route')
})
beforeEach(() => {
  db.exec('DELETE FROM paths; DELETE FROM contents; DELETE FROM images; DELETE FROM files; DELETE FROM state')
  const place = { id: 'p', kind: 'study' as const, parts: [], exercises: [], step: 0, seconds: 0 }
  const books = ['one', 'two'].map((id) => ({ id, course: course(id + '-pdf'), place, studied: 24 }))
  db.prepare('INSERT INTO state VALUES(1,7,?)').run(JSON.stringify({ current: 'one', books }))
  for (const { id } of books) {
    generate.editPath(id, (p) => ({
      ...p,
      consent: '2026-12-22',
      models: { exercises: 'small' },
      efforts: { teach: 'high' },
      covered: [id + '-pdf'],
      modules: [{ id: 'm', title: 'Module', goal: '', parts: [] }],
    }))
    generate.saveImage(id + '-pdf', 1, new Uint8Array([1]))
    db.prepare('INSERT INTO files VALUES(?,?)').run(id + '-pdf', new Uint8Array([1]))
    db.prepare('INSERT INTO contents VALUES(?,?,?)').run(id + '-part', id, '{}')
  }
})
after(() => {
  if (previousData === undefined) delete process.env.FOLIO_DATA
  else process.env.FOLIO_DATA = previousData
  rmSync(data, { recursive: true, force: true })
})

test('a paused review round-trips through both save formats without completing or replacing it', async () => {
  const workspace = saved()
  const [book, other] = workspace.books
  const place = {
    ...book.place!,
    kind: 'review' as const,
    exercises: ['a', 'b'],
    step: 1,
    seconds: 31,
    stepStarted: 17,
    draft: 'unfinished',
    inputs: { b: { response: { truth: false }, hint: true } },
    paused: true,
  }
  const save = { id: book.id, index: 0, rev: 7, progress: { place, studied: book.studied } }
  assert.equal((await post(save, 'state')).status, 200)
  const paused = { ...book, place }
  assert.deepEqual(saved().books, [paused, other])

  // An old timer tick cannot undo the pause.
  assert.equal((await post({ ...save, progress: { place: book.place } }, 'state')).status, 409)
  assert.deepEqual(saved().books, [paused, other])
  const resumed = { ...paused, place: { ...place, paused: false } }
  workspace.books[0] = resumed
  assert.equal((await post({ rev: 8, workspace }, 'state')).status, 200)
  const read = state.GET(new Request(origin + '/api/state', { headers: { host: '127.0.0.1:3177' } }))
  assert.deepEqual(await read.json(), { rev: 9, workspace })
})

test('invalid pause flags and elapsed times leave the last saved lesson intact', async () => {
  const workspace = saved()
  const [book] = workspace.books
  const place = { ...book.place, paused: 'true' }
  const invalid = { ...workspace, books: [{ ...book, place }] }
  assert.equal((await post({ rev: 7, workspace: invalid }, 'state')).status, 400)
  for (const progress of [
    { place },
    { place: { ...place, paused: true, seconds: -1 } },
    { session: { id: 's', paused: true, elapsed: -2 } },
  ]) {
    const res = await post({ rev: 7, progress, index: 0, id: book.id }, 'state')
    assert.equal(res.status, 400)
  }
  assert.deepEqual(saved(), workspace)
})

test('completions are saved with the closed lesson, kept by other saves and optional in older courses', async () => {
  const [book, other] = saved().books
  const completions = [{ id: 'p', kind: 'study', title: 'Part', day: '2026-12-23', seconds: 20 }]
  const save = { id: book.id, index: 0, rev: 7, progress: { studied: 44, completions } }
  for (const seconds of [-1, '20', undefined]) {
    const progress = { ...save.progress, completions: [{ ...completions[0], seconds }] }
    assert.equal((await post({ ...save, progress }, 'state')).status, 400)
  }
  assert.equal((await post(save, 'state')).status, 200)
  const { place, ...rest } = book
  const finished = { ...rest, studied: 44, completions }
  assert.deepEqual(saved().books, [finished, other])
  // The same request again is refused, and a save that leaves completions out keeps them.
  assert.equal((await post(save, 'state')).status, 409)
  const next = { ...place!, id: 'q' }
  assert.equal((await post({ ...save, rev: 8, progress: { place: next, studied: 44 } }, 'state')).status, 200)
  assert.deepEqual(saved().books, [{ ...finished, place: next }, other])
})

test('starting over keeps settings, materials and permission but nothing studied or generated', async () => {
  const other = saved().books[1]
  const res = await post({ action: 'reset', book: 'one', rev: 7 })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).rev, 8)
  const [book, untouched] = saved().books
  assert.deepEqual(book, {
    id: 'one',
    course: JSON.parse(
      JSON.stringify({ ...course('one-pdf'), guided: undefined, objectives: [], attempts: [] }),
    ),
  })
  assert.deepEqual(untouched, other)
  const path = generate.readPath('one')
  assert.deepEqual([path.modules, path.covered, path.consent], [[], [], '2026-12-22'])
  assert.equal(path.models.exercises, 'small')
  assert.equal(path.efforts.teach, 'high')
  assert.deepEqual(Object.keys(generate.readContents('one')), [])
  assert.deepEqual(Object.keys(generate.readContents('two')), ['two-part'])
  assert.deepEqual([count('files'), count('images')], [2, 2])
})

test('deleting removes all the data of one course and opens another', async () => {
  assert.equal((await post({ action: 'delete', book: 'one', rev: 7 })).status, 200)
  const workspace = saved()
  assert.equal(workspace.current, 'two')
  assert.deepEqual(
    workspace.books.map((b) => b.id),
    ['two'],
  )
  for (const table of ['files', 'images', 'paths', 'contents']) assert.equal(count(table), 1, table)
  // The app always needs a course to show.
  assert.equal((await post({ action: 'delete', book: 'two', rev: 8 })).status, 409)
  assert.equal(count('files'), 1)
})

test('an outdated tab or a running generation changes nothing', async () => {
  const original = saved()
  assert.equal((await post({ action: 'delete', book: 'one', rev: 6 })).status, 409)
  let finish = () => {}
  const job = generate.startJob(
    'one',
    { kind: 'skeleton', label: 'x' },
    () => new Promise((r) => (finish = r)),
  )
  assert.equal((await post({ action: 'reset', book: 'one', rev: 7 })).status, 409)
  finish()
  await job
  assert.deepEqual(saved(), original)
  assert.equal(count('contents'), 2)
})

test('saved steps, option indices, timing and bilingual drafts survive full and progress writes', async () => {
  const workspace = saved()
  const b = workspace.books[0]
  const step = { id: 'ex', phase: 'practice' as const, seconds: 120, required: true, exerciseId: 'ex' }
  b.place = {
    ...b.place!,
    paused: true,
    draft: 'my answer',
    inputs: { ex: { response: { selected: [2, 0] } } },
    timing: { ex: 9 },
    seconds: 9,
    plan: [step],
  }
  assert.equal((await post({ rev: 7, workspace }, 'state')).status, 200)
  const save = { rev: 8, id: b.id, index: 0, progress: { place: b.place, studied: b.studied } }
  assert.equal(
    (await post({ ...save, progress: { place: { ...b.place, plan: [step, step] } } }, 'state')).status,
    400,
  )
  assert.equal((await post(save, 'state')).status, 200)
  assert.deepEqual(saved(), workspace)
  assert.equal((await post(save, 'state')).status, 409)
})

test('a restorable SQLite snapshot reopens an old bilingual course before the first additive write', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const workspace = saved()
  const b = workspace.books[0]
  const ref = { sourceId: b.course.sources[0].id, page: 1 }
  const legacy = {
    lesson: { blocks: [{ type: 'text', text: 'Accesso temporaneo' }], practice: [], summary: [] },
    images: 0,
    exercises: [
      {
        id: 'q',
        objectiveId: 'o',
        type: 'open',
        skill: 'explain',
        question: 'Perché?',
        questionEn: 'Why?',
        contextEn: 'Yesterday',
        criteria: ['Spiega'],
        model: 'Limita i danni',
        modelEn: 'Limit damage',
        refs: [ref],
      },
    ],
  }
  b.place = {
    ...b.place!,
    paused: true,
    seconds: 73,
    step: 1,
    parts: ['one-part'],
    draft: 'Only grant',
    inputs: { q: { hint: true } },
  }
  b.course.sources[0].pages[0].details = 'Original note'
  b.completions = [{ id: 's', day: '2026-12-22', kind: 'review', seconds: 52 }]
  db.prepare('UPDATE contents SET data=? WHERE part=?').run(JSON.stringify(legacy), 'one-part')
  db.prepare('UPDATE state SET data=? WHERE id=1').run(JSON.stringify(workspace))
  const backup = join(data, 'legacy-backup.sqlite')
  db.prepare('VACUUM INTO ?').run(backup)
  const open = state.GET(new Request(origin + '/api/state', { headers: { host: '127.0.0.1:3177' } }))
  const read = await open.json()
  assert.equal(read.rev, 7)
  assert.deepEqual(read.workspace.books[0].place, b.place)
  assert.equal(read.workspace.books[0].course.attempts[0].origin, 'review')
  assert.deepEqual(saved(), workspace)
  assert.deepEqual(generate.readContents(b.id)['one-part'], legacy)
  read.workspace.books[0].course.annotations = []
  assert.equal((await post(read, 'state')).status, 200)
  assert.deepEqual(saved(), read.workspace)
  assert.deepEqual(generate.readContents(b.id)['one-part'], legacy)
  const restored = new DatabaseSync(backup, { readOnly: true })
  try {
    assert.equal(restored.prepare('PRAGMA quick_check').get()!.quick_check, 'ok')
    assert.deepEqual(
      JSON.parse(restored.prepare('SELECT data FROM state WHERE id=1').get()!.data as string),
      workspace,
    )
    assert.deepEqual(
      JSON.parse(restored.prepare('SELECT data FROM contents WHERE part=?').get('one-part')!.data as string),
      legacy,
    )
    assert.equal(restored.prepare('SELECT length(data) AS n FROM files WHERE id=?').get(ref.sourceId)!.n, 1)
  } finally {
    restored.close()
  }
})

test('invalid phase and draft clocks in new checkpoints cannot replace saved work', async () => {
  const initial = saved()
  const b = initial.books[0]
  for (const change of [
    { breakAt: -1 },
    { elapsedBefore: -1 },
    { inputs: { q: { beforeOptions: -1 } } },
    { inputs: { q: { response: { selected: [-1] } } } },
  ]) {
    const place = { ...b.place, ...change }
    assert.equal((await post({ index: 0, id: b.id, progress: { place }, rev: 7 }, 'state')).status, 400)
    assert.equal(
      (await post({ workspace: { ...initial, books: [{ ...b, place }] }, rev: 7 }, 'state')).status,
      400,
    )
  }
  assert.deepEqual(initial, saved())
})
