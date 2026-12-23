import type { Activity, Notebook, Ref, Course } from './types'
export type Screen = 'Today' | 'Course' | 'Percorso' | 'Study' | 'Exam' | 'Statistiche'
export type Actions = {
  book: Notebook
  today: string
  update: (patch: Partial<Notebook> | ((latest: Notebook) => Partial<Notebook> | undefined)) => void
  saveStatus: 'saving' | 'saved' | 'error'
  go: (screen: Screen) => void
  start: (activities: Activity[], minutes: number) => void
  resume: () => void
  source: (ref: Ref) => void
  history: () => void
  edit: () => void
  add: () => void
  create: () => void
  settings: () => void
  ai: boolean
}
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export async function request(url: string, body?: unknown, signal?: AbortSignal) {
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const res = await fetch(
    '/api/' + url,
    payload === undefined
      ? { cache: 'no-store', signal }
      : {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: url === 'state' && payload.length < 16000,
        },
  )
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw Error('Could not reach Folio. Make sure the local server is running.')
  const data = await res.json()
  if (!res.ok) throw new RequestError(data.error || 'Could not save your changes.', res.status)
  return data
}
export function lookup(course: Course, ref: Ref) {
  const source = course.sources.find((s) => s.id === ref.sourceId && !s.heldOut)
  return { source, page: source?.pages.find((p) => p.number === ref.page) }
}
export function excerpt(course: Course, ref: Ref) {
  const { source, page } = lookup(course, ref)
  if (
    !page ||
    !source ||
    (page.needsAttention && !page.details?.trim()) ||
    !['notes', 'solution'].includes(source.kind)
  )
    return []
  return [
    { ...ref, kind: source.kind, text: [page.text, page.details].filter(Boolean).join('\n').slice(0, 6000) },
  ]
}
export const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.'
