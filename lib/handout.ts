import { courseOf, readContents, readPath } from './generate'
import { pathLectures } from './lectures'
import type { Contents, PathModule, PathPart } from './path'
import type { Exercise, LessonContent } from './path-schema'
import { optionalBlocks, scopedContents } from './scope'
import { teachingPage } from './source-eligibility'

export interface HandoutPart {
  part: PathPart
  lecture: string
  module: string
  lesson: LessonContent
  optional: number[]
  exercises: Exercise[]
}
/** Lessons to read away from the app, with everything the printed page needs. */
export interface Handout {
  book: string
  course: string
  title: string
  parts: HandoutPart[]
  /** Names of the documents that figures are taken from, by "source:page". */
  pages: Record<string, string>
}

const order = ['inline', 'core', 'consolidation', 'recap', 'joint']
/** Questions held back for reviews only measure something if they are still new. */
export function printedExercises(module: PathModule, part: PathPart, contents: Contents) {
  const complete = module.parts.every((p) => contents[p.id])
  const place = (e: Exercise) => order.indexOf(e.quick ? 'inline' : (e.purpose ?? 'core'))
  return contents[part.id].exercises
    .filter((e) => e.purpose !== 'reserve' && (e.purpose !== 'joint' || complete))
    .sort((a, b) => place(a) - place(b) || a.difficulty - b.difficulty)
}

/** The lessons that are ready in the chosen modules, in the order of the path. */
export function makeHandout(book: string, modules: string[], exercises: boolean): Handout {
  const course = courseOf(book)
  const path = readPath(book)
  const contents = scopedContents(course, readContents(book))
  const chosen = new Set(modules)
  const parts = pathLectures(course, path.modules).flatMap(({ title, sections }) =>
    sections
      .filter((m) => chosen.has(m.id))
      .flatMap((module) =>
        module.parts
          .filter((p) => contents[p.id])
          .map((part): HandoutPart => ({
            part,
            lecture: title,
            module: module.title,
            lesson: contents[part.id].lesson,
            optional: [...optionalBlocks(course, part, contents[part.id])],
            exercises: exercises ? printedExercises(module, part, contents) : [],
          })),
      ),
  )
  const pages: Handout['pages'] = {}
  for (const { lesson } of parts)
    for (const block of lesson.blocks) {
      const ref = block.type === 'figure' && block.refs?.[0]
      const found = ref && teachingPage(course, ref)
      if (found) pages[ref.sourceId + ':' + ref.page] = found.source.name
    }
  const only = chosen.size === 1 && path.modules.find((m) => chosen.has(m.id))
  return { book, course: course.name, title: only ? only.title : course.name, parts, pages }
}
