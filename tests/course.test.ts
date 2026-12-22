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
const post = (body: unknown) =>
  route.POST(
    new Request(origin + '/api/course', {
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
