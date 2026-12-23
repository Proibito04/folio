import type { Exercise } from './path-schema'
import type { Attempt, Place } from './types'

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
