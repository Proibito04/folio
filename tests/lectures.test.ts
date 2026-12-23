import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approve, type StudyPath, type PathModule } from '../lib/path'
import { courseLectures, pathLectures, pairDrafts, unassignedPages, integrateLectures } from '../lib/lectures'
import type { Course } from '../lib/types'

const chapters = [
  'Security by design e Zero Trust',
  'Firewall: obiettivi, architettura e policy',
  'Access Control List e packet filtering',
  'Filtering avanzato e Stateful Firewall',
  'Proxy Firewall e architetture di protezione',
  'Anomalie nelle Firewall Policy',
  'Security Event Logging e gestione dei log',
]
function legacy() {
  const sources: Course['sources'] = [
    {
      name: 'Network Security.pdf',
      kind: 'notes',
      id: 's',
      questions: [],
      fingerprint: 'unique',
      pages: chapters
        .flatMap((title) => Array.from({ length: 6 }, () => title))
        .map((text, i) => ({ text, number: i + 1 })),
    },
  ]
  const modules: PathModule[] = chapters.map((title, n) => ({
    id: 'm' + n,
    title,
    goal: 'Explain ' + title,
    parts: [0, 1].map((k) => ({
      id: 'm' + n + 'p' + k,
      title: title + ' ' + k,
      objectives: [0, 1, 2].map((j) => {
        const page = n * 6 + k * 3 + j + 1
        return {
          id: 'o' + page,
          title: 'Tema ' + page,
          description: 'Spiega ' + page,
          apply: true,
          refs: [{ sourceId: 's', page }],
        }
      }),
    })),
  }))
  const path: StudyPath = {
    covered: ['s'],
    modules,
    exam: '',
    lang: 'it',
    models: {},
    efforts: {},
    skipped: [],
  }
  const course = approve(
    { name: 'Security', minutes: 50, examDate: '', format: 'Written', attempts: [], objectives: [], sources },
    path,
  )
  return { course, path }
}

test('the five firewall chapters share one lecture in both indexes, with all 30 outcomes and 12 attempts intact', () => {
  const { course, path } = legacy()
  for (const o of course.objectives.slice(6, 18))
    course.attempts.push({
      id: 'a' + o.id,
      sessionId: 'old',
      objectiveId: o.id,
      day: '2026-12-22',
      skill: 'explain',
      question: o.title,
      answer: 'a',
      feedback: 'ok',
      result: 'correct',
      assisted: false,
      seconds: 20,
    })
  const before = structuredClone({ course, path })
  const lectures = pathLectures(course, path.modules)
  const topics = courseLectures(course)
  assert.deepEqual(
    lectures.map((l) => l.title),
    [chapters[0], 'Firewall', chapters[6]],
  )
  assert.deepEqual(
    topics.map((l) => l.title),
    lectures.map((l) => l.title),
  )
  assert.deepEqual(
    lectures[1].sections.map((m) => m.title),
    chapters.slice(1, 6),
  )
  const ids = new Set(topics[1].sections.flat().map((o) => o.id))
  assert.equal(ids.size, 30)
  assert.equal(course.attempts.filter((a) => ids.has(a.objectiveId)).length, 12)
  assert.deepEqual(
    lectures.flatMap((l) => l.sections),
    path.modules,
  )
  assert.deepEqual(
    topics.flatMap((l) => l.sections.flat()),
    course.objectives,
  )
  assert.deepEqual({ course, path }, before)
})

test('lecture boundaries take priority over a similar title and a deck containing many lectures', () => {
  const { course, path } = legacy()
  course.sources[0].name = '03_Lezione_05_Firewall.pdf'
  assert.equal(pathLectures(course, path.modules.slice(1, -1))[0].sections.length, 5)
  path.modules.forEach((m, i) => {
    m.lecture = i < 3 ? 'Prima lezione' : 'Seconda lezione'
  })
  const edited = approve(course, path)
  assert.deepEqual(
    pathLectures(edited, path.modules).map((l) => l.sections.length),
    [3, 4],
  )
  assert.deepEqual(
    courseLectures(edited).map((l) => l.sections.length),
    [3, 4],
  )
  assert.deepEqual(
    edited.objectives.map((o) => o.refs),
    course.objectives.map((o) => o.refs),
  )
})

test('pairing adjacent single-part drafts never crosses lectures or modifies a frozen module', () => {
  const { path } = legacy()
  const drafts = path.modules.map((m, i) => ({
    ...m,
    lecture: i < 3 ? 'Uno' : 'Due',
    parts: m.parts.slice(0, 1),
  }))
  drafts[5].generation = { lang: 'it', version: 2, parts: [drafts[5].parts[0].id] }
  const copy = structuredClone(drafts)
  const result = pairDrafts(drafts)
  assert.deepEqual(
    result.map((m) => m.parts.length),
    [2, 1, 2, 1, 1],
  )
  assert.deepEqual(
    result.flatMap((m) => m.parts),
    drafts.flatMap((m) => m.parts),
  )
  assert.deepEqual(drafts, copy)
  assert.equal(result[3], drafts[5])
})

test('coverage counts only eligible teaching pages without an explanation or objective', () => {
  const { course, path } = legacy()
  assert.deepEqual(unassignedPages(course, path), [])
  const removed = path.modules.pop()!
  const refs = removed.parts.flatMap((p) => p.objectives.flatMap((o) => o.refs))
  path.skipped = [{ reason: 'Copyright', refs: refs.slice(0, 1) }]
  course.sources.push({
    ...course.sources[0],
    id: 'held',
    heldOut: true,
    fingerprint: 'secret',
    kind: 'exam',
    pages: [{ number: 1, text: 'Confidential' }],
  })
  path.covered.push('held')
  assert.deepEqual(unassignedPages(course, path), refs.slice(1))
})

test('additions go beside their lecture while existing sections, manual objectives and order are retained', () => {
  const { course, path } = legacy()
  const [a, b, c, extra] = path.modules
  a.lecture = 'Reti'
  b.lecture = 'Firewall'
  c.lecture = 'Logging'
  extra.lecture = 'FIREWALL'
  const modules = integrateLectures(course, [a, b, c], [extra])
  assert.deepEqual(modules, [a, b, extra, c])
  const manual = { ...course.objectives[0], id: 'manual', include: false, guided: false }
  course.objectives.push(manual)
  assert.ok(approve(course, path).objectives.some((o) => o.id === manual.id))
  const repeated = [a, b, { ...extra, lecture: a.lecture, title: a.title }]
  const edited = approve(course, { ...path, modules: repeated })
  assert.deepEqual(
    courseLectures(edited).flatMap((l) => l.sections.flat()),
    edited.objectives,
  )
})

test('a syllabus can group two non-adjacent imported topics without reordering a guided lesson', () => {
  const { course } = legacy()
  const [a, b, c] = course.objectives.map((o) => ({ ...o, guided: false }))
  a.chapter = c.chapter = 'Lichens'
  b.chapter = 'Flora'
  course.objectives = [a, b, c]
  course.sources.push({ ...course.sources[0], id: 'syllabus', kind: 'syllabus', fingerprint: 'syllabus' })
  assert.deepEqual(
    courseLectures(course).map((l) => l.sections.flat().map((o) => o.id)),
    [[a.id, c.id], [b.id]],
  )
})
