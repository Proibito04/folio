import { attached, lessonPassages, type Anchor, type Passage } from './annotations'
import { stepsFor, type Contents, type StudyPath } from './path'
import { visibleSteps } from './session'
import type { Course, Notebook, Ref } from './types'

const same = (a: Ref, b: Ref) => a.page === b.page && a.sourceId === b.sourceId
function eligibleSource(course: Course, ref: Ref) {
  const source = course.sources.find((s) => s.id === ref.sourceId)
  if (!source || source.heldOut || !['notes', 'solution', 'syllabus'].includes(source.kind)) return
  if (
    course.sources.some(
      (s) =>
        s.heldOut &&
        ((s.fingerprint && s.fingerprint === source.fingerprint) ||
          (s.examId && s.examId.trim().toLowerCase() === source.examId?.trim().toLowerCase())),
    )
  )
    return
  return source
}
export function selectionPage(course: Course, ref: Ref) {
  const source = eligibleSource(course, ref)
  if (!source) return
  const page = source.pages.find((p) => p.number === ref.page)
  if (page?.text.trim()) return { source, page }
}

/** For old lessons these are optional pages to consult, never block citations. */
export function pageChoices(course: Course, passage: Passage) {
  const pages = passage.refs?.length ? passage.refs : (passage.partRefs ?? [])
  return pages.filter((ref, i) => selectionPage(course, ref) && pages.findIndex((r) => same(r, ref)) === i)
}

const windowed = (text: string, start: number, end: number) => {
  const width = 6000
  const left = Math.max(0, Math.min(text.length - width, Math.floor((start + end - width) / 2)))
  return text.slice(left, left + width)
}

type Context = { quote: string; block?: string; page?: string; pageOrigin?: 'block' | 'part' | 'selection' }

/** Project only permitted text. A request can identify a location but never
 * supply the page, block, exercise or course context sent to the model. */
export function selectionContext(
  course: Course,
  path: StudyPath,
  contents: Contents,
  anchor: Anchor,
  chosen?: Ref,
): { data: Context; ref?: Ref; objectiveId?: string } | undefined {
  const { location, start, end } = anchor
  if (!anchor.quote.trim()) return
  if (location.surface !== 'lesson') {
    const { sourceId, page } = location
    const ref = { sourceId, page }
    const found = selectionPage(course, ref)
    if (!found || chosen || (location.surface === 'pdf' && !found.source.pdf)) return
    const text = found.page.text
    if (!attached(anchor, { location, text, key: 'source', label: '' })) return
    return {
      data: { quote: text.slice(start, end), page: windowed(text, start, end), pageOrigin: 'selection' },
      ref,
    }
  }
  const part = path.modules.flatMap((m) => m.parts).find((p) => p.id === location.partId)
  const lesson = contents[location.partId]?.lesson
  if (!part || !lesson) return
  const passage = lessonPassages(part, lesson).find((p) => p.key === location.blockId)
  if (!passage || !attached(anchor, passage)) return
  const verified = !!passage.refs?.length
  const refs = verified ? passage.refs! : (passage.partRefs ?? [])
  if (
    refs.some(
      (ref) =>
        !passage.partRefs?.some((r) => same(r, ref)) ||
        !eligibleSource(course, ref)?.pages.some((p) => p.number === ref.page),
    )
  )
    return
  const choices = pageChoices(course, passage)
  const ref = chosen ? choices.find((r) => same(r, chosen)) : verified ? choices[0] : undefined
  if (chosen && !ref) return
  const quote = passage.text.slice(start, end)
  const data: Context = { quote, block: windowed(passage.text, start, end) }
  if (ref) {
    const text = selectionPage(course, ref)!.page.text
    const offset = Math.max(0, text.indexOf(quote))
    data.page = windowed(text, offset, offset + quote.length)
    data.pageOrigin = verified ? 'block' : 'part'
  }
  return { data, ref, objectiveId: passage.objectiveId }
}

export type Help = { place: string; exercises: string[] } | { session: string; index: number }

/** Hints are determined from the saved session, never a flag in the request. */
export function assistanceFor(
  book: Notebook,
  contents: Contents,
  anchor: Anchor,
  objectiveId?: string,
): Help | undefined {
  const { place, session, course } = book
  if (!place) return session?.stage === 'question' ? { session: session.id, index: session.index } : undefined
  const step = place.plan && visibleSteps(place.plan)[place.step]
  let exercise = step?.exerciseId
  let reading = step?.phase === 'read' ? step.part : undefined
  if (!place.plan) {
    if (place.kind === 'review') exercise = place.exercises[place.step]
    else {
      const current = stepsFor(place.parts, contents)[place.step]
      if (current?.kind === 'exercise') exercise = current.exercise.id
      else if (current?.kind === 'read') reading = current.part
    }
  }
  const { location } = anchor
  const ids = exercise
    ? [exercise]
    : reading
      ? (contents[reading]?.exercises ?? [])
          .filter((e) => e.quick && (!place.plan || place.plan.some((s) => s.exerciseId === e.id)))
          .filter((e) =>
            location.surface === 'lesson'
              ? location.partId === reading && (!objectiveId || e.objectiveId === objectiveId)
              : e.refs.some((r) => same(r, location)),
          )
          .map((e) => e.id)
      : []
  const exercises = ids.filter((id) => {
    const previous = course.attempts.findLast((a) => a.sessionId === place.id && a.exerciseId === id)
    const input = place.inputs?.[id]
    return (
      !previous || input?.retryStarted !== undefined || (previous.result !== 'correct' && !input?.solution)
    )
  })
  if (exercises.length) return { place: place.id, exercises }
}

export function recordHelp(book: Notebook, help: Help): Partial<Notebook> | undefined {
  const { place, session } = book
  if ('session' in help) {
    if (session?.id === help.session && session.index === help.index && session.stage === 'question')
      return { session: { ...session, assisted: true } }
  } else if (place?.id === help.place) {
    const inputs = { ...place.inputs }
    for (const id of help.exercises) inputs[id] = { ...inputs[id], consulted: true }
    return { place: { ...place, inputs } }
  }
}
