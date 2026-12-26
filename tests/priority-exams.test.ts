import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importSource, textPages } from '../lib/materials'
import { approve, type StudyPath } from '../lib/path'
import { examPriorities } from '../lib/priority-exams'
import type { Course, Source } from '../lib/types'

const course: Course = {
  name: 'Reti',
  examDate: '',
  minutes: 20,
  format: 'Written',
  attempts: [],
  sources: [],
  objectives: [],
}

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
      title: 'VPN',
      goal: '',
      parts: [
        {
          id: 'p',
          title: 'IPsec',
          objectives: ['Security Policy Database (SPD)', 'AH ed ESP', 'SSL VPN', 'GRE'].map(
            (title, index) => ({
              id: 'o' + index,
              title,
              apply: false,
              description: '',
              refs: [],
            }),
          ),
        },
      ],
    },
  ],
}

test('the preview matches a draft and an approved outline, counting each exam once', async () => {
  let draft = course
  for (const [name, text] of [
    ['Gennaio', 'Confrontare le diverse VPN.\n\n1. A cosa serve la SPD?\n2. Spiegare la SPD.'],
    ['Giugno', '1. Descrivere la Security Policy Database.\n2. Come si usa ESP?'],
    ['Settembre', 'Spiegare il ruolo di AH.'],
  ]) {
    draft = await importSource(draft, { kind: 'exam', name, pdf: true, pages: textPages(text) })
  }
  const before = structuredClone(draft)
  const expected = {
    total: 3,
    matches: [
      { id: 'o0', score: 7, reason: '2 su 3 appelli · Gennaio · p. 2' },
      { id: 'o1', score: 7, reason: '2 su 3 appelli · Giugno · p. 1' },
    ],
  }
  assert.deepEqual(examPriorities(draft, path), expected)
  assert.deepEqual(draft, before)
  assert.deepEqual(examPriorities(approve(draft, path), path), expected)
  const expanded = structuredClone(path)
  expanded.modules[0].parts[0].objectives[0].title = 'Security Policy Database'
  assert.deepEqual(examPriorities(draft, expanded), expected)
})

function paper(id: string, text: string, extra: Partial<Source> = {}): Source {
  return {
    id,
    kind: 'exam',
    name: id,
    examId: id,
    fingerprint: id + '-hash',
    pages: [{ number: 1, text }],
    questions: [{ page: 1, text, topic: '', task: 'Explain', objectiveIds: [] }],
    ...extra,
  }
}

test('a topic can be referenced by a full name or one of its listed acronyms', () => {
  const draft = structuredClone(path)
  draft.modules[0].parts[0].objectives[0].title = 'Security Association (SA) e SAD'
  const sources = [
    paper('A', 'Descrivere una Security Association.'),
    paper('B', 'Quali sono le proprietà di una SA?'),
    paper('C', 'Come si usa la SAD?'),
    paper('D', 'Il candidato sa spiegare il funzionamento di una VPN?'),
  ]
  const result = examPriorities({ ...course, sources }, draft)
  assert.deepEqual(result.matches, [{ id: 'o0', score: 8, reason: '3 su 4 appelli · A · ¶ 1' }])
})

test('keeps linked questions and excludes duplicates, practice, held-out copies and unreadable exams', () => {
  const linked = paper('Febbraio', 'Quale strumento useresti in questo scenario?')
  linked.questions[0].objectiveIds = ['o3', 'obsolete']
  const sources = [
    linked,
    paper('Copia', 'Parlami di ESP.', { examId: ' febbraio ' }),
    paper('Scansione', 'Che cosa indica la SPD?', { fingerprint: linked.fingerprint }),
    paper('Simulazione', 'A cosa serve GRE?', { heldOut: true }),
    paper('Riservato', 'Descrivi GRE.', { examId: 'Simulazione' }),
    paper('Ristampa', 'Confronta AH ed ESP.', { fingerprint: 'Simulazione-hash' }),
    paper('Estratto', 'A cosa serve GRE?'),
    paper('Esercizi', 'Spiegare la SPD.', { kind: 'practice' }),
    paper('Ricordi', 'Spiegare ESP.', { kind: 'recalled' }),
    paper('Pagina mancante', 'Descrivi ESP.', { pages: [] }),
    paper('Vuoto', '', { questions: [] }),
    paper('Numeri', '2026'),
  ]
  assert.deepEqual(examPriorities({ ...course, sources }, path), {
    total: 1,
    matches: [{ id: 'o3', score: 10, reason: '1 su 1 appello · Febbraio · ¶ 1' }],
  })
  assert.deepEqual(examPriorities(course, path), { total: 0, matches: [] })
})

test('filters withheld questions within an eligible paper and clamps rare matches to 1', () => {
  const mock = paper('Mock', 'Spiega il significato di SPD.')
  const actual = paper('Esame', '1. Spiega il significato di SPD.\n2. Descrivi GRE.')
  actual.questions = [mock.questions[0], { ...actual.questions[0], text: 'Descrivi GRE.' }]
  const sources = [
    { ...mock, heldOut: true },
    actual,
    ...Array.from({ length: 21 }, (_, i) => paper('Esame ' + i, 'Spiegare i protocolli della rete ' + i)),
  ]
  const result = examPriorities({ ...course, sources }, path)
  assert.equal(result.total, 22)
  assert.deepEqual(
    result.matches.map(({ id, score }) => ({ id, score })),
    [{ id: 'o3', score: 1 }],
  )
})
