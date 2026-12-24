import type { Exercise, Slot } from './path-schema'
import type { Attempt, Place, Response } from './types'

export const stages = ['recognise', 'distinguish', 'compare', 'infer', 'apply', 'transfer'] as const
export type ChoiceStage = (typeof stages)[number]
export function validFollowUpCount(items: unknown[]) {
  return [2, 3, 4, 9].includes(items.length)
}

export const stageLabels: Record<ChoiceStage, string> = {
  recognise: 'Riconosci',
  distinguish: 'Distingui',
  compare: 'Confronta',
  infer: 'Deduci',
  apply: 'Applica',
  transfer: 'Nuovo scenario',
}

/** The server fixes the progression before generation, including repair calls. */
export function choiceStages(count: NonNullable<Slot['choiceCount']>, concept = false): ChoiceStage[] {
  if (count === 10)
    return concept
      ? [
          'recognise',
          'recognise',
          'recognise',
          'recognise',
          'compare',
          'compare',
          'compare',
          'apply',
          'apply',
          'apply',
        ]
      : [
          'recognise',
          'distinguish',
          'distinguish',
          'compare',
          'compare',
          'infer',
          'infer',
          'apply',
          'apply',
          'transfer',
        ]
  if (count === 3) return ['recognise', 'compare', 'apply']
  if (count === 4) return ['recognise', 'distinguish', 'compare', 'apply']
  return ['recognise', 'distinguish', 'compare', 'infer', 'transfer']
}

type Choice = Extract<Exercise, { type: 'choice' }>

export function choiceItems(e: Choice) {
  return [{ stage: 'recognise' as const, question: e.question, options: e.options }, ...(e.followUps ?? [])]
}

/** Preserve the original option indexes on the first question, including legacy drafts. */
export function choiceSelections(response: Response, count: number) {
  return Array.from({ length: count }, (_, i) =>
    i === 0 ? (response.selected ?? []) : (response.moreSelected?.[i - 1] ?? []),
  )
}

export function choiceQuestion(e: Choice) {
  return e.followUps
    ? choiceItems(e)
        .map((q, i) => i + 1 + '. ' + q.question)
        .join('\n')
    : e.question
}

/** A quick verification uses just the independent first scenario of a reserve.
 * The shared id keeps a later review of the entire set from counting as fresh. */
export function quickView(e: Exercise): Exercise {
  if (e.type !== 'choice' || e.purpose !== 'reserve' || !e.followUps) return e
  const { followUps, choiceCount, ...first } = e
  return first
}

export function selectedText(e: Choice, response: Response, field: 'why' | 'text') {
  const items = choiceItems(e)
  const selections = choiceSelections(response, items.length)
  return items
    .map(({ options }, i) => {
      const text = selections[i]
        .map((index) => options[index]?.[field])
        .filter(Boolean)
        .join(' · ')
      return items.length > 1 ? i + 1 + '. ' + text : text
    })
    .join('\n')
}

/** One assignment per session and item. Never resample on navigation or reload. */
export function reviewChoiceDisplay(
  place: Place,
  item: Pick<Exercise, 'id' | 'type' | 'quick'>,
): Attempt['choiceDisplay'] {
  const step = place.plan?.[place.step]
  if (
    !place.optionsPilot ||
    place.kind !== 'review' ||
    place.quick ||
    place.verification ||
    step?.phase !== 'review' ||
    step.exerciseId !== item.id ||
    item.type !== 'choice' ||
    item.quick
  )
    return
  let hash = 2166136261
  for (const char of place.id + ':' + item.id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) % 5 === 0 ? 'recall-first' : 'immediate'
}

/** Shuffle complete option records, including their feedback, only before first storage. */
export function shuffleOptions<T>(options: readonly T[], random: () => number = Math.random): T[] {
  const shuffled = [...options]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

/** A permutation must not turn a correct explanation into a false one. */
export function positionDependent(...texts: string[]) {
  return texts.some(
    (text) =>
      /\b(?:all|none|both|either|any) (?:of )?(?:the )?(?:above|below|preceding|following|previous)\b/i.test(
        text,
      ) ||
      /\b(?:tutt[ei]|nessun[ao]|entrambe) (?:delle |le )?(?:risposte |opzioni )?(?:precedenti|seguenti|sopra|di cui sopra)\b/i.test(
        text,
      ) ||
      /\b(?:[Cc]hoices?|[Aa]nswers?|[Oo]ptions?|[Rr]ispost[ae]|[Oo]pzion[ei])\s+(?:(?:corrett[ao]|correct)\s+)?(?:(?:è|is)\s+)?\(?[A-F1-6]\b/.test(
        text,
      ) ||
      /\b[A-F]\)?\s+(?:is|è) (?:in)?correct\b/i.test(text) ||
      /\b[A-F]\)?\s+è (?:corrett[ao]|giust[ao]|sbagliat[ao])\b/.test(text) ||
      /\b(?:first|second|third|fourth|fifth|sixth|prima|seconda|terza|quarta|quinta|sesta) (?:choice|answer|option|opzione|risposta)\b/i.test(
        text,
      ) ||
      /\b[A-F]\)?\s*(?:,|and|or|e|o|\+|&)\s*\(?[A-F]\b/.test(text) ||
      /^\s*\(?[A-F1-6][.):]\s/.test(text),
  )
}
