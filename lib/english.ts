import type { Attempt, Review } from './types'

type English = NonNullable<Review['english']>
type Correction = English['corrections'][number]

const words = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '')
    .replace(/[‘’]/g, "'")
    .match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? []
const numbers = (text: string) => text.match(/\d+(?:[.,]\d+)*/g)?.join(' ')

// Count the words affected, ignoring shared context and cosmetic punctuation.
// A one-word agreement error still counts even inside a long quotation.
function localChange({ original, better }: Correction) {
  const before = words(original)
  const after = words(better)
  if (!before.length || !after.length || numbers(original) !== numbers(better)) return false
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = 0
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end))
    end++
  const changed = Math.max(before.length, after.length) - start - end
  return changed > 0 && changed <= 4
}

// "choose" in "chooses" is neither a target nor a second occurrence.
function uniqueQuote(answer: string, quote: string) {
  const word = /[\p{L}\p{N}_]/u
  let match = -1
  for (let i = answer.indexOf(quote); i >= 0; i = answer.indexOf(quote, i + 1)) {
    if (word.test(answer[i - 1] ?? '') || word.test(answer[i + quote.length] ?? '')) continue
    if (match >= 0) return -1
    match = i
  }
  return match
}

/** Build the full text from the same edits the student sees. Locate every
 * quote in the original answer so that edits cannot change later matches. */
export function applyEnglishCorrections(answer: string, proposal: Omit<English, 'improved'>): English {
  const edits: { start: number; end: number; correction: Correction }[] = []
  for (const correction of proposal.corrections) {
    if (!localChange(correction)) continue
    const start = uniqueQuote(answer, correction.original)
    if (start < 0) continue
    const end = start + correction.original.length
    if (edits.some((edit) => start < edit.end && end > edit.start)) continue
    edits.push({ start, end, correction })
    if (edits.length === 4) break
  }
  edits.sort((a, b) => a.start - b.start)
  let improved = answer
  for (let i = edits.length - 1; i >= 0; i--) {
    const { start, end, correction } = edits[i]
    improved = improved.slice(0, start) + correction.better + improved.slice(end)
  }
  return { clarity: proposal.clarity, corrections: edits.map((e) => e.correction), improved }
}

/** Older attempts may include unchanged phrases or a free rewrite. Keep the
 * saved attempt intact and use only the student's own text as the source. */
export function reviewForAttempt({
  review,
  reasonText,
  answer,
}: Pick<Attempt, 'review' | 'reasonText' | 'answer'>) {
  if (!review?.english) return review
  return { ...review, english: applyEnglishCorrections(reasonText ?? answer, review.english) }
}
