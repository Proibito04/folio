import type { Course, ExamQuestion, Page, Ref, Source } from './types'

const normalize = (text?: string) => text?.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ') ?? ''
const examId = (s: Source) => normalize(s.examId || (s.kind === 'exam' ? s.name : ''))

/** Source edits replace the array. Share the index across planning, grading
 * and review of the same snapshot, without retaining previous courses. */
const indexes = new WeakMap<Source[], ReturnType<typeof build>>()
function build(sources: Source[]) {
  const files = new Set<string>()
  const exams = new Set<string>()
  const protectedText = new Set<string>()
  const ids = new Set<string>()
  const duplicate = new Set<string>()
  for (const source of sources) {
    if (ids.has(source.id)) duplicate.add(source.id)
    ids.add(source.id)
    if (!source.heldOut) continue
    files.add(normalize(source.fingerprint))
    exams.add(examId(source))
    for (const page of source.pages) {
      protectedText.add(normalize(page.text))
      protectedText.add(normalize(page.details))
    }
    for (const question of source.questions) protectedText.add(normalize(question.text))
  }
  files.delete('')
  exams.delete('')
  protectedText.delete('')
  const withheld = (text?: string) => protectedText.size > 0 && protectedText.has(normalize(text))
  const allowed = new Map<string, { source: Source; pages: Map<number, Page> }>()
  for (const source of sources) {
    if (
      source.heldOut ||
      duplicate.has(source.id) ||
      files.has(normalize(source.fingerprint)) ||
      exams.has(examId(source))
    )
      continue
    const pages = new Map<number, Page>()
    const numbers = new Set<number>()
    for (const page of source.pages) {
      // Repeated numbers make an anchor ambiguous. Exclude both occurrences.
      if (numbers.has(page.number)) pages.delete(page.number)
      else if (!withheld(page.text) && !withheld(page.details)) pages.set(page.number, page)
      numbers.add(page.number)
    }
    if (pages.size) allowed.set(source.id, { source, pages })
  }
  return { allowed, withheld }
}

function index(course: Course) {
  const saved = indexes.get(course.sources)
  if (saved) return saved
  const result = build(course.sources)
  indexes.set(course.sources, result)
  return result
}

export function eligibleSource(course: Course, source: Source) {
  return index(course).allowed.get(source.id)?.source === source
}

export function eligiblePage(course: Course, ref: Ref) {
  const entry = index(course).allowed.get(ref.sourceId)
  const page = entry?.pages.get(ref.page)
  if (entry && page) return { source: entry.source, page }
}

export function teaches(source: Source) {
  return ['notes', 'solution', 'syllabus'].includes(source.kind)
}

export function teachingPage(course: Course, ref: Ref) {
  const found = eligiblePage(course, ref)
  if (found && teaches(found.source)) return found
}

export function eligibleQuestion(course: Course, source: Source, question: ExamQuestion) {
  return (
    eligiblePage(course, { sourceId: source.id, page: question.page })?.source === source &&
    !index(course).withheld(question.text)
  )
}
