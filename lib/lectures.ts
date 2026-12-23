import { teachingPage } from './source-eligibility'
import type { Course, Ref, Objective } from './types'
import type { PathModule, StudyPath } from './path'

type Section<T> = { title: string; lecture?: string; refs: Ref[]; value: T }
type Lecture<T> = { title: string; sections: T[] }

const key = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

// Only compare fields the outline editor can change. Background progress
// never invalidates an edit, while another tab's reordering or addition does.
export function outlineKey(path: StudyPath) {
  return JSON.stringify(path.modules.map(({ id, title, lecture }) => [id, title, lecture]))
}

// Older outlines have no lecture field. Prefer numbered lecture decks. In a
// combined PDF a heading such as "X: foundations" can anchor subsequent
// sections naming X. Require repeated evidence before spanning a subheading.
// This is a read-only index. Never infer new exam scope or change study IDs.
function group<T>(course: Course, entries: Section<T>[]): Lecture<T>[] {
  const decks = entries.map(({ refs }) => {
    const notes = new Set(
      refs.map((ref) => teachingPage(course, ref)?.source).filter((s) => s?.kind === 'notes'),
    )
    return notes.size === 1 ? [...notes][0] : undefined
  })
  const groups: Lecture<T>[] = []
  for (let i = 0; i < entries.length;) {
    const current = entries[i]
    let title = current.lecture || current.title
    let end = i + 1
    if (current.lecture) {
      while (entries[end]?.lecture && key(entries[end].lecture!) === key(title)) end++
    } else {
      const deck = decks[i]
      const name = deck?.name
        .replace(/\.pdf$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim()
      let limit = end
      while (limit < entries.length && !entries[limit].lecture && decks[limit] === deck) limit++
      if (name && /\b(?:lecture|lesson|lezione|lez)\s*\d+\b/i.test(name)) {
        title = name
        end = limit
      } else {
        const subject = /^([^:]{2,60}):/.exec(current.title)?.[1]?.trim()
        if (subject) {
          const words = (s: string) => ' ' + key(s).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' '
          const matches = (at: number) => at < limit && words(entries[at].title).includes(words(subject))
          while (matches(end) || (matches(end + 1) && matches(end + 2))) {
            title = subject
            end += matches(end) ? 1 : 2
          }
        }
      }
    }
    groups.push({
      title: end > i + 1 || current.lecture ? title : current.title,
      sections: entries.slice(i, end).map((e) => e.value),
    })
    i = end
  }
  return groups
}

export function pathLectures(course: Course, modules: PathModule[]) {
  return group(
    course,
    modules.map((m) => ({
      title: m.title,
      lecture: m.lecture,
      value: m,
      refs: m.parts.flatMap((p) => p.objectives.flatMap((o) => o.refs)),
    })),
  )
}

export function courseLectures(course: Course) {
  const sections: Section<Objective[]>[] = []
  // Syllabus imports can attach distant topics to the same chapter. Keep
  // those together, while guided sections always follow the lecture order.
  const chapters = new Map<string, Section<Objective[]>>()
  const syllabus = course.sources.some((s) => s.kind === 'syllabus')
  for (const o of course.objectives) {
    let section = o.guided ? sections.at(-1) : chapters.get(o.chapter)
    if (
      !section ||
      section.title !== o.chapter ||
      (o.guided && (!section.value[0].guided || section.lecture !== o.lecture))
    ) {
      section = {
        title: o.chapter,
        lecture: !o.guided && syllabus ? o.chapter : o.lecture,
        refs: [],
        value: [],
      }
      sections.push(section)
      if (!o.guided) chapters.set(o.chapter, section)
    }
    section.refs.push(...o.refs)
    section.value.push(o)
  }
  return group(course, sections)
}

/** Fit additions next to the correct lecture when it has a single location.
 * The existing modules and their relative order stay intact. */
export function integrateLectures(course: Course, existing: PathModule[], added: PathModule[]) {
  const lectures = pathLectures(course, existing)
  const rest: PathModule[] = []
  for (const module of added) {
    const matches = lectures.filter((l) => module.lecture && key(l.title) === key(module.lecture))
    if (matches.length === 1 && matches[0].sections.every((m) => m.lecture)) matches[0].sections.push(module)
    else rest.push(module)
  }
  return [...lectures.flatMap((l) => l.sections), ...rest]
}

// Combine only *new* one-part drafts from the same lecture. The two parts
// retain their full teaching and assessment budgets and all their evidence.
export function pairDrafts(modules: PathModule[]) {
  const paired: PathModule[] = []
  for (const m of modules) {
    const a = paired.at(-1)
    if (
      a?.lecture &&
      m.lecture &&
      key(a.lecture) === key(m.lecture) &&
      a.parts.length === 1 &&
      m.parts.length === 1 &&
      !a.generation &&
      !m.generation
    ) {
      const combined = a.title + ' · ' + m.title
      paired[paired.length - 1] = {
        ...a,
        title: combined.length <= 140 ? combined : a.lecture,
        goal: a.goal + ' ' + m.goal,
        parts: [...a.parts, ...m.parts],
      }
    } else paired.push(m)
  }
  return paired
}

export const unassignedReason = 'Non assegnate dal modello, da controllare'
export function unassignedPages(course: Course, path: StudyPath) {
  const assigned = new Set<string>()
  const mark = (r: Ref) => assigned.add(r.sourceId + ':' + r.page)
  for (const module of path.modules)
    for (const part of module.parts) for (const objective of part.objectives) objective.refs.forEach(mark)
  for (const skip of path.skipped) if (skip.reason !== unassignedReason) skip.refs.forEach(mark)
  return course.sources
    .filter((s) => path.covered.includes(s.id))
    .flatMap((s) =>
      s.pages
        .map((p) => ({ sourceId: s.id, page: p.number }))
        .filter((r) => !assigned.has(r.sourceId + ':' + r.page) && teachingPage(course, r)),
    )
}
