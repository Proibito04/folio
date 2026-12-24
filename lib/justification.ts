import type { Lang } from './path'
import type { Exercise } from './path-schema'

export const justificationWordLimit = 20
export const justificationCharLimit = 160

/** Validate new model answers without restricting saved exercises or student drafts. */
export function isBriefJustification(model: string, lang: Lang) {
  const text = model.trim()
  if (
    !text ||
    text.length > justificationCharLimit ||
    /[\r\n]/.test(text) ||
    text.split(/\s+/).length > justificationWordLimit
  )
    return false
  const sentences = new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(text)
  return Array.from(sentences).length === 1
}

/** Old lessons may contain several paragraphs. Prefer a complete sentence
 * from the saved model, or a shorter reason already attached to the key. */
export function referenceReason(e: Extract<Exercise, { type: 'choiceJustify' }>, lang: Lang) {
  const translation = lang === 'en' && e.modelEn
  const model = translation || e.model
  const locale = translation ? 'en' : (e.lang ?? 'it')
  const sentences = new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(model)
  const first = sentences.containing(0)?.segment.trim() || model
  if (translation || isBriefJustification(first, locale)) return first
  const why = e.options.find((o) => o.correct)?.why
  return why && isBriefJustification(why, locale) ? why : first
}
