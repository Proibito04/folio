import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alignText, anchorAt, attached, lessonPassages, type Passage } from '../lib/annotations'
import { annotationList } from '../lib/annotation-schema'

const source: Passage = {
  key: 'source',
  label: 'Notes',
  text: 'Folio · Folio · ☘️',
  location: { surface: 'source', sourceId: 's1', page: 1 },
}

test('repeated quotes use exact offsets and surrounding text, fail closed after edits', () => {
  const anchor = anchorAt(source, 8, 13)
  assert.equal(anchor.quote, 'Folio')
  assert.equal(anchor.prefix, 'Folio · ')
  assert.equal(attached(anchor, source), true)
  assert.equal(attached(anchor, { ...source, location: { surface: 'pdf', sourceId: 's1', page: 1 } }), true)
  assert.equal(
    attached(anchor, { ...source, location: { surface: 'source', sourceId: 's1', page: 2 } }),
    false,
  )
  assert.equal(
    attached(anchor, { ...source, location: { surface: 'source', sourceId: 's2', page: 1 } }),
    false,
  )
  assert.equal(attached(anchor, { ...source, text: source.text + ' changed' }), false)
  assert.equal(attached({ ...anchor, start: 0, end: 5 }, source), false)
  assert.equal(attached({ ...anchor, quote: 'FOLIO' }, source), false)
  assert.equal(attached({ ...anchor, revision: 'old' }, source), false)
})

test('multi-run text layer with spaces and soft line breaks maps in both directions', () => {
  const text = 'Testo di prova\nTesto di prova'
  const rendered = 'Testodipro-vaTestodiprova'
  const alignment = alignText(text, rendered)!
  assert.deepEqual(alignment.toText(13, 25), { start: 15, end: 29 })
  assert.deepEqual(alignment.toDom(15, 29), { start: 13, end: 25 })
  assert.equal(alignText(text, 'Testo diverso'), undefined)
  assert.equal(alignment.toText(1, 1), undefined)
})

test('course annotation schema accepts page notes, rejects oversized and duplicate edits', () => {
  const blank = { ...source, text: '' }
  const note = {
    id: 'one',
    label: 'slide 1',
    anchor: anchorAt(blank, 0, 0),
    colour: 'mint',
    note: 'private transcription',
  }
  assert.equal(attached(note.anchor, blank), true)
  assert.equal(annotationList.safeParse([note]).success, true)
  assert.equal(annotationList.safeParse([note, note]).success, false)
  assert.equal(annotationList.safeParse([{ ...note, note: 'x'.repeat(3001) }]).success, false)
  assert.equal(annotationList.safeParse([{ ...note, colour: 'red' }]).success, false)
})

test('lesson blocks exclude checks and preserve indices and meaningful spaces across Rich formatting', () => {
  const passages = lessonPassages(
    { id: 'p', title: 'part', objectives: [] },
    {
      blocks: [
        { type: 'text', title: 'Motivo', text: 'Ogni **privilege**\n- si `limita`' },
        {
          type: 'check',
          slot: {
            id: 's',
            objectiveId: 'o',
            skill: 'explain',
            difficulty: 1,
            type: 'choice',
            focus: 'PRIVATE',
            refs: [],
          },
        },
        { type: 'code', title: 'Esempio', code: 'print()' },
        {
          type: 'figure',
          title: 'Permessi',
          caption: 'Il report è in **sola lettura**.',
          box: [50, 450, 950, 900],
          refs: [{ sourceId: 's1', page: 2 }],
          objectiveId: 'o',
        },
      ],
      summary: ['Idea'],
      practice: [],
    },
  )
  assert.deepEqual(
    passages.map((p) => p.key),
    ['0', '2', '3', 'summary'],
  )
  assert.equal(passages[2].text, 'Permessi\nIl report è in sola lettura.')
  assert.deepEqual(passages[2].refs, [{ sourceId: 's1', page: 2 }])
  assert.equal(passages[2].objectiveId, 'o')
  assert.equal(passages[0].text, 'Motivo\nOgni privilege\nsi limita')
  assert.equal(JSON.stringify(passages).includes('PRIVATE'), false)
  assert.ok(alignText(passages[0].text, 'MotivoOgni privilegesi limita'))
})

test('annotation saves reject malformed and stale edits, survive progress and reset, then go with their deleted course', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const data = mkdtempSync(join(tmpdir(), 'folio-annotations-'))
  const previous = process.env.FOLIO_DATA
  process.env.FOLIO_DATA = data
  t.after(() => {
    if (previous === undefined) delete process.env.FOLIO_DATA
    else process.env.FOLIO_DATA = previous
    rmSync(data, { recursive: true, force: true })
  })
  const { database } = await import('../lib/local')
  const state = await import('../app/api/state/route')
  const courses = await import('../app/api/course/route')
  const db = database()
  const origin = 'http://127.0.0.1:3177'
  const headers = { host: '127.0.0.1:3177', origin, 'content-type': 'application/json' }
  const send = (path: 'course' | 'state', body: unknown) =>
    (path === 'course' ? courses : state).POST(
      new Request(origin + '/api/' + path, { method: 'POST', headers, body: JSON.stringify(body) }),
    )
  const course = {
    name: 'course',
    examDate: '2027-01-30',
    minutes: 30,
    format: '',
    sources: [],
    objectives: [],
    attempts: [],
  }
  const workspace = {
    current: 'a',
    books: [
      { id: 'a', course },
      { id: 'b', course },
    ],
  }
  db.prepare('INSERT INTO state VALUES(1,1,?)').run(JSON.stringify(workspace))
  const get = async () =>
    (await state.GET(new Request(origin + '/api/state', { headers })).json()).workspace.books
  const note = { id: 'n', anchor: anchorAt(source, 0, 5), label: 'notes', note: 'private', colour: 'mint' }
  const save = (colour: string) =>
    send('state', {
      rev: 1,
      workspace: {
        ...workspace,
        books: [{ id: 'a', course: { ...course, annotations: [{ ...note, colour }] } }, workspace.books[1]],
      },
    })
  assert.equal((await save('xyz')).status, 400)
  assert.equal((await save('mint')).status, 200)
  assert.equal((await save('rose')).status, 409)
  assert.equal((await send('state', { rev: 2, index: 0, id: 'a', progress: { studied: 6 } })).status, 200)
  assert.equal((await send('course', { rev: 3, book: 'a', action: 'reset' })).status, 200)
  assert.deepEqual((await get())[0].course.annotations, [note])
  assert.equal((await send('course', { rev: 4, book: 'a', action: 'delete' })).status, 200)
  assert.deepEqual(await get(), [workspace.books[1]])
})
