import { test } from 'node:test'
import assert from 'node:assert/strict'
import { correctPage, importSource, inspectPage, reconcile, repairSymbols, textPages } from '../lib/materials'
import type { Course } from '../lib/types'

const empty: Course = {
  objectives: [],
  attempts: [],
  sources: [],
  name: 'Course',
  minutes: 15,
  format: 'Written',
  examDate: '2027-01-30',
}

const notes = {
  name: 'Foundations.pdf',
  kind: 'notes',
  pdf: true,
  pages: [
    { number: 27, text: 'Least privilege\nGrant only the permissions needed for the task.' },
    { number: 32, text: 'Defense in depth\nUse independent layers of protection.' },
  ],
} as const

const slides = () => ({ ...notes, pages: [...notes.pages] })
const syllabus = {
  name: 'Outline',
  kind: 'syllabus' as const,
  pages: textPages('Chapter 1: Principles\n1. Explain least privilege\n2. Describe threat models'),
}

test('pasted text keeps paragraph references and derives topics from definitions', async () => {
  const pages = textPages(
    'Photosynthesis converts sunlight into energy in plants.\r\n \r\n\nCells are the basic units of life.',
  )
  const course = await importSource(empty, { name: 'Biology', kind: 'notes', pages })
  assert.deepEqual(
    course.objectives.map((o) => o.title),
    ['Explain Photosynthesis', 'Explain Cells'],
  )
  assert.deepEqual(
    course.objectives.map((o) => o.refs[0].page),
    [1, 2],
  )
  assert.equal(empty.sources.length, 0)
  await assert.rejects(importSource(empty, { name: '', kind: 'notes', pages: textPages(' ') }))
})

test('slide references survive import, objective suggestions cannot cite missing pages', async () => {
  const course = await importSource(empty, slides(), [
    { title: 'Explain least privilege', chapter: 'Access', page: 27 },
    { title: 'Made up', chapter: 'Nowhere', page: 30 },
  ])
  const [least, depth] = course.objectives
  assert.equal(course.objectives.length, 2)
  assert.equal(least.title, 'Explain least privilege')
  assert.equal(least.chapter, 'Access')
  assert.match(depth.title, /defense in depth/i)
  assert.equal(least.refs[0].page, 27)
  assert.equal(depth.refs[0].page, 32)
  assert.equal(depth.refs[0].sourceId, course.sources[0].id)
  assert.ok(course.objectives.every((obj) => !obj.missing && !obj.outOfScope))
})

test('syllabus sets scope and exposes coverage gaps in either import order', async () => {
  for (const [first, second] of [
    [slides(), syllabus],
    [syllabus, slides()],
  ]) {
    const course = await importSource(await importSource(empty, first), second)
    assert.equal(course.objectives.length, 3)
    const least = course.objectives.find((obj) => /privilege/.test(obj.title))!
    assert.equal(least.chapter, 'Chapter 1: Principles')
    assert.equal(least.refs.length, 2)
    assert.equal(least.missing, false)
    const missing = course.objectives.find((obj) => obj.missing)!
    assert.equal(missing.title, 'Describe threat models')
    assert.equal(missing.outOfScope, false)
    const outside = course.objectives.find((obj) => obj.outOfScope)!
    assert.match(outside.title, /depth/)
    outside.include = true
    assert.ok(reconcile(course).objectives.every((obj) => !obj.outOfScope))
    const edited = reconcile({
      ...course,
      objectives: [least],
      sources: course.sources.filter((s) => s.kind === 'syllabus'),
    })
    assert.equal(edited.objectives.length, 1)
    assert.equal(edited.objectives[0].missing, true)
    assert.equal(edited.objectives[0].refs.length, 1)
  }
})

test('unreadable pages and diagrams require details before they can support an objective', async () => {
  assert.ok(inspectPage({ number: 2, text: '' }).needsAttention)
  assert.ok(inspectPage({ number: 3, text: '� � � � Something appears unreadable.' }).needsAttention)
  const course = await importSource(
    empty,
    {
      name: 'Chapter 1',
      kind: 'notes',
      pages: [{ number: 4, text: 'Least privilege\nConsider the diagram below.' }],
    },
    [{ title: 'Unsupported suggestion', page: 4, chapter: 'Basics' }],
  )
  assert.equal(course.objectives[0].missing, true)
  assert.equal(course.objectives[0].title, 'Explain Least privilege')
  const page = course.sources[0].pages[0]
  assert.equal(page.needsAttention, true)
  const updated = correctPage(
    course,
    course.sources[0].id,
    4,
    'The time limit and the permitted task must both be specified.',
  )
  assert.equal(updated.objectives[0].missing, false)
  assert.equal(course.objectives[0].missing, true)
})

test('bullets and operators from symbol fonts do not make a slide unreadable', async () => {
  const text = 'CBC mode (II)\n\uf06e\nsplit P in blocks\n\uf06e\nCn = enc(K, Pn \uf0c5 Cn-1)'
  const page = { number: 1, text }
  assert.equal(inspectPage(page).needsAttention, undefined)
  const course = await importSource(empty, { name: 'Crypto', kind: 'notes', pdf: true, pages: [page] })
  assert.equal(
    course.sources[0].pages[0].text,
    'CBC mode (II)\n• split P in blocks\n• Cn = enc(K, Pn ⊕ Cn-1)',
  )
  assert.deepEqual(
    course.objectives.map((o) => [o.title, o.missing]),
    [['Explain CBC mode', false]],
  )

  const reason = 'Some text could not be decoded. Check the original and supply the missing text.'
  const old = reconcile({
    ...course,
    sources: [{ ...course.sources[0], pages: [{ ...page, needsAttention: true, reason }] }],
  })
  assert.equal(old.objectives[0].missing, true)
  const repaired = repairSymbols(old)
  assert.deepEqual(repaired, course)
  assert.equal(repairSymbols(repaired), repaired)
  // The same file is still recognised.
  await assert.rejects(
    importSource(repaired, { name: 'Copy', kind: 'notes', pdf: true, pages: [page] }),
    /Already imported/,
  )
})

test('agenda, credits and bibliography slides are not topics, and questions keep their words', async () => {
  const credit = '\n© A. Teacher (University, 2025)\n'
  const pages = [
    'Agenda\n• what we will see today' + credit + 1,
    'Why is security important?\nAttacks have a cost.' + credit + 2,
    '© A. Teacher (University, 2025)\nFirewall\nFilters the traffic.\n3',
    'Bibliography (in Italian)\nA very good book' + credit + 4,
  ].map((text, i) => ({ number: i + 1, text }))
  const course = await importSource(empty, { name: 'Deck', kind: 'notes', pdf: true, pages })
  assert.deepEqual(
    course.objectives.map((o) => o.title),
    ['Why is security important', 'Explain Firewall'],
  )
})

test('transcribing a blank page gives the first objective and preserves later manual removals', async () => {
  const course = await importSource(empty, { name: 'Scan', kind: 'notes', pages: [{ number: 2, text: '' }] })
  const id = course.sources[0].id
  assert.equal(course.objectives.length, 0)
  const updated = correctPage(course, id, 2, 'A leaf converts sunlight into energy.')
  assert.equal(updated.objectives.length, 1)
  assert.equal(updated.objectives[0].missing, false)
  assert.equal(updated.objectives[0].refs[0].page, 2)
  const edited = correctPage({ ...updated, objectives: [] }, id, 2, 'A leaf transforms sunlight into energy.')
  assert.equal(edited.objectives.length, 0)
})

test('deck headers and numbered titles do not hide the slide topic', async () => {
  const course = await importSource(empty, {
    name: 'Slides',
    kind: 'notes',
    pdf: true,
    pages: ['Slide 1: Introduction', 'Slide 2: Laws of motion', 'Slide 3: Gravity'].map((title, i) => ({
      number: i + 1,
      text: 'Science 101\n' + title + '\nSome interesting facts here.',
    })),
  })
  assert.deepEqual(
    course.objectives.map((o) => o.title),
    ['Explain Introduction', 'Explain Laws of motion', 'Explain Gravity'],
  )
})

test('answer choices belong with their question, corrections do not become extra questions', async () => {
  const course = await importSource(empty, {
    kind: 'recalled',
    name: 'Practice',
    pages: textPages('Which factor is a PIN?\nA. Knowledge\nB. Possession\nC. Neither'),
  })
  const updated = correctPage(course, course.sources[0].id, 1, 'There was another choice.')
  assert.equal(updated.sources[0].questions.length, 1)
  assert.equal(updated.sources[0].questions[0].task, 'Multiple choice')
})

const exam = {
  kind: 'exam' as const,
  name: 'Exam A',
  examId: 'May 10 AM',
  pages: textPages(
    'Question 1 (8 points) Apply least privilege to this case.\nQ2: Explain defence-in-depth. [3]\n3. What is thermodynamics?',
  ),
}

test('duplicate exams count once and standalone exercises remain separate', async () => {
  let course = await importSource(empty, exam)
  await assert.rejects(importSource(course, { ...exam, name: 'Copy', examId: 'B' }), /Already imported/)
  await assert.rejects(
    importSource(course, { ...exam, pages: textPages('New text'), examId: ' MAY  10 AM ' }),
    /Already imported/,
  )
  assert.equal(course.objectives.length, 0)
  const practice = {
    name: 'Exercise',
    kind: 'practice' as const,
    pages: textPages('Explain least privilege in your own words.'),
  }
  course = await importSource(await importSource(course, practice), slides())
  assert.equal(course.sources.filter((s) => s.kind === 'exam').length, 1)
  const [apply, explain, missing] = course.sources[0].questions
  assert.equal(apply.task, 'Apply')
  assert.equal(apply.points, 8)
  assert.equal(apply.objectiveIds[0], course.objectives[0].id)
  assert.equal(course.objectives[0].bothSkills, true)
  assert.equal(explain.points, 3)
  assert.equal(explain.objectiveIds[0], course.objectives[1].id)
  assert.equal(missing.points, undefined)
  assert.equal(missing.objectiveIds.length, 0)
  assert.match(missing.topic, /thermodynamics/)
  assert.equal(course.sources[1].questions[0].objectiveIds[0], course.objectives[0].id)
})

test('a set-aside paper keeps raw prompts for the timed test, without topic links or duplicates', async () => {
  const course = await importSource(await importSource(empty, slides()), { ...exam, heldOut: true })
  const paper = course.sources[1]
  assert.equal(paper.questions.length, 3)
  assert.ok(paper.questions.every((q) => q.text.length && !q.objectiveIds.length && !q.topic))
  assert.ok(course.objectives.every((obj) => !obj.bothSkills && obj.refs.length === 1))
  await assert.rejects(importSource(course, { ...exam, kind: 'notes' }), /Already imported/)
})
