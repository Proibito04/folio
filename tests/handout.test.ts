import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import type { PartContent, StudyPath } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import type { Course } from '../lib/types'

const data = mkdtempSync(join(tmpdir(), 'folio-handout-test-'))
const previousData = process.env.FOLIO_DATA
const previousBrowser = process.env.FOLIO_CHROMIUM
let local: typeof import('../lib/local')
let generate: typeof import('../lib/generate')
let handout: typeof import('../lib/handout')
let print: typeof import('../lib/print')
let route: typeof import('../app/api/pdf/route')

const source = (id: string) => ({
  id,
  name: id + '.pdf',
  kind: 'notes' as const,
  fingerprint: id,
  questions: [],
  pages: [{ number: 1, text: 'Text of ' + id }],
})
const course: Course = {
  name: 'Reti',
  examDate: '',
  minutes: 50,
  format: '',
  guided: true,
  objectives: [],
  attempts: [],
  sources: [source('slides'), { ...source('secret'), heldOut: true }],
}
const part = (id: string) => ({
  id,
  title: 'Parte ' + id,
  objectives: [{ id: 'o-' + id, title: id, description: '', apply: false, refs: [] }],
})
const modules: StudyPath['modules'] = [
  { id: 'm1', lecture: 'Lezione 1', title: 'Primo', goal: '', parts: [part('a'), part('b')] },
  { id: 'm2', lecture: 'Lezione 2', title: 'Secondo', goal: '', parts: [part('c')] },
  { id: 'm3', lecture: 'Lezione 2', title: 'Vuoto', goal: '', parts: [part('d')] },
]
const exercise = (id: string, objectiveId: string, change: Partial<Exercise> = {}) =>
  ({
    id,
    objectiveId,
    type: 'cloze',
    skill: 'explain',
    difficulty: 1,
    focus: '',
    refs: [],
    question: 'q',
    hint: 'h',
    explanation: 'e',
    text: '___',
    gaps: [{ answer: 'x', accept: [] }],
    ...change,
  }) as Exercise
const content = (id: string): PartContent => ({
  images: 0,
  lesson: {
    blocks: [
      { type: 'text', text: 'Testo' },
      ...['slides', 'secret'].map((sourceId) => ({
        type: 'figure' as const,
        title: 'Figura',
        caption: 'Didascalia',
        box: [0, 0, 500, 500] as [number, number, number, number],
        refs: [{ sourceId, page: 1 }],
      })),
    ],
    summary: ['Punto'],
    practice: [],
  },
  exercises: [
    exercise(id + '-joint', 'o-' + id, { purpose: 'joint' }),
    exercise(id + '-reserve', 'o-' + id, { purpose: 'reserve' }),
    exercise(id + '-recap', 'o-' + id, { purpose: 'recap' }),
    exercise(id + '-hard', 'o-' + id, { purpose: 'core', difficulty: 3 }),
    exercise(id + '-easy', 'o-' + id, { purpose: 'core' }),
    exercise(id + '-inline', 'o-' + id, { purpose: 'inline', quick: true, difficulty: 2 }),
  ],
})
const save = (id: string) =>
  local
    .database()
    .prepare('INSERT INTO contents VALUES(?,?,?)')
    .run(id, 'b', JSON.stringify(content(id)))
const get = (query: string, headers: Record<string, string> = { host: '127.0.0.1:3177' }) =>
  route.GET(new Request('http://127.0.0.1:3177/api/pdf?' + query, { headers }))

before(async () => {
  process.env.FOLIO_DATA = data
  local = await import('../lib/local')
  generate = await import('../lib/generate')
  handout = await import('../lib/handout')
  print = await import('../lib/print')
  route = await import('../app/api/pdf/route')
})
beforeEach(() => {
  const db = local.database()
  db.exec('DELETE FROM paths; DELETE FROM contents; DELETE FROM state')
  db.prepare('INSERT INTO state VALUES(1,1,?)').run(
    JSON.stringify({ current: 'b', books: [{ id: 'b', course }] }),
  )
  generate.editPath('b', (p) => ({ ...p, modules }))
})
after(() => {
  for (const [name, value] of [
    ['FOLIO_DATA', previousData],
    ['FOLIO_CHROMIUM', previousBrowser],
  ] as const)
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  rmSync(data, { recursive: true, force: true })
})

test('a handout follows the path, skips unwritten lessons and never reveals review questions', () => {
  save('c')
  save('a')
  const all = handout.makeHandout('b', ['m3', 'm2', 'm1'], true)
  assert.equal(all.title, 'Reti')
  assert.deepEqual(
    all.parts.map((p) => [p.part.id, p.lecture, p.module]),
    [
      ['a', 'Lezione 1', 'Primo'],
      ['c', 'Lezione 2', 'Secondo'],
    ],
  )
  // The joint recap needs part B, which has not been written yet.
  const ids = () => handout.makeHandout('b', ['m1'], true).parts[0].exercises.map((e) => e.id)
  assert.deepEqual(ids(), ['a-inline', 'a-easy', 'a-hard', 'a-recap'])
  save('b')
  assert.deepEqual(ids(), ['a-inline', 'a-easy', 'a-hard', 'a-recap', 'a-joint'])

  const theory = handout.makeHandout('b', ['m1'], false)
  assert.equal(theory.title, 'Primo')
  assert.ok(theory.parts.every((p) => !p.exercises.length))
  // A paper set aside after the lesson was written stays hidden.
  assert.deepEqual(theory.pages, { 'slides:1': 'slides.pdf' })
})

test('the download refuses other sites, unknown courses and modules without lessons', async () => {
  save('a')
  assert.equal((await get('book=b&module=m1', { host: 'example.com' })).status, 403)
  assert.equal(
    (await get('book=b&module=m1', { host: '127.0.0.1:3177', 'sec-fetch-site': 'cross-site' })).status,
    403,
  )
  assert.equal((await get('book=b&module=m3')).status, 404)
  assert.equal((await get('book=b')).status, 404)
  assert.equal((await get('book=missing&module=m1')).status, 500)
})

test('download names keep accents and drop characters that files cannot have', () => {
  const name = (title: string) =>
    decodeURIComponent(print.attachment(title).replace("attachment; filename*=UTF-8''", ''))
  assert.equal(name('Perché serve l’IPsec (AH/ESP): "tunnel"?'), 'Perché serve l’IPsec (AH ESP) tunnel.pdf')
  assert.equal(name(' \n '), 'Folio.pdf')
  assert.doesNotMatch(print.attachment("Dell'altro (2)\r\nX: y"), /[\r\n()]|filename.*''.*'/)
  // Cutting a long title must not leave half an emoji, which cannot be encoded.
  assert.match(print.attachment('a'.repeat(119) + '😀'), /\.pdf$/)
})
