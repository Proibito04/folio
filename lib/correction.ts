import { request, type Actions } from './client'
import type { Review } from './types'

type English = NonNullable<Review['english']>
// This registry contains request identities only. Remounting a card cannot
// start a second request; after a reload the stored answer is retryable.
const active = new Set<string>()
const listeners = new Set<() => void>()
export const pending = (key: string) => active.has(key)
export function subscribe(change: () => void) {
  listeners.add(change)
  return () => {
    listeners.delete(change)
  }
}
export async function once(key: string, work: () => Promise<void>) {
  if (active.has(key)) return
  active.add(key)
  listeners.forEach((change) => change())
  try {
    await work()
  } finally {
    active.delete(key)
    listeners.forEach((change) => change())
  }
}

export function storeEnglish(update: Actions['update'], id: string, english: English) {
  update(({ course }) => {
    const found = course.attempts.find((a) => a.id === id)
    if (!found || found.review?.lang !== 'en' || found.review.english) return
    return {
      course: {
        ...course,
        attempts: course.attempts.map((a) =>
          a === found ? { ...found, review: { ...found.review!, english } } : a,
        ),
      },
    }
  })
}

/** Receive an early reply in the local submission closure. After the grade is
 * committed, independently patch only this attempt, even after navigation. */
export function correctEnglish(
  book: string,
  exercise: string,
  attemptId: string,
  answer: string,
  deliver: (english: English) => void,
  signal?: AbortSignal,
) {
  return once(attemptId, async () => {
    try {
      const data = await request(
        'path',
        { action: 'english', book, exercise, attemptId, answer, lang: 'en' },
        signal,
      )
      if (!signal?.aborted && data.attemptId === attemptId && data.english) deliver(data.english)
    } catch {
      // Absence of a result when no request is pending exposes the retry.
    }
  })
}
