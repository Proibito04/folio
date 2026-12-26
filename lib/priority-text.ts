import type { PathObjective } from './path'
import { eligibleSource, teaches, teachingPage } from './source-eligibility'
import type { Course } from './types'

const labels: [RegExp, number][] = [
  [/\b(?:priorita (?:assoluta|massima)|fondamental[ei]|indispensabil[ei])\b/, 10],
  [/\b(?:priorita alta|alta priorita|molto importante|da esame)\b/, 8],
  [/\b(?:priorita media|media priorita)\b/, 6],
  [/\b(?:priorita bassa|bassa priorita|ripasso concettuale|solo (?:un )?(?:ripasso|concetti))\b/, 4],
]

const words = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const includes = (phrase: string, value: string) =>
  value.length > 1 && (' ' + phrase + ' ').includes(' ' + value + ' ')
const pageRange =
  /(?:^|\b(?:pag(?:in[ae])?|pp?|slides?)\.?\s*)(\d+)\b(?:\s*(?:[-–—−‑]|a(?:lla)?)\s*(\d+)\b)?/i
const bareRange = /\b(\d+)\s*[-–—−‑]\s*(\d+)\b/

type Match = { id: string; score: number; reason: string }

/** Match only against the outline. Numbers are PDF pages, never offsets into a concatenation of files. */
export function textPriorities(
  course: Course,
  objectives: PathObjective[],
  text: string,
  sourceId?: string,
): { matches: Match[]; unmatched: string[] } {
  const documents = course.sources.filter((s) => teaches(s) && eligibleSource(course, s))
  const allowPages = !!sourceId || documents.length === 1
  const topics = objectives.flatMap(({ id, title, refs }) => {
    const pages = refs.filter((ref) => (!sourceId || sourceId === ref.sourceId) && teachingPage(course, ref))
    if (!pages.length) return []
    const name = words(title)
    const initials = name
      .split(' ')
      .map((word) => word[0])
      .join('')
    return [{ id, name, initials, pages }]
  })

  const best = new Map<string, { match: Match; explicit: boolean; named: boolean; width: number }>()
  const unmatched: string[] = []
  let heading: number | undefined
  const lines = text.replace(/(\/\s*10)\s*(?:[,.;]|\be\b)/gi, '$1\n').split(/[\n\r;]+|\.\s+(?=\p{Lu})/u)
  for (const raw of lines) {
    const line = raw
      .replace(/[|`*#]/g, ' ')
      .replace(/^\s*(?:[-•–—]|\d+[.)])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!line) continue
    const ratings = [...line.matchAll(/(?<![\d.,-])(-?\d+(?:[.,]\d+)?)\s*\/\s*10\b/g)]
    const rating = ratings[0]
    const rest = line.replace(rating?.[0] ?? '', '').trim()
    const pages = rest.match(pageRange) ?? rest.match(bareRange)
    const from = Number(pages?.[1])
    const to = Number(pages?.[2] ?? from)
    const title = rest
      .replace(pages?.[0] ?? '', '')
      .replace(/\(\s*\)/g, '')
      .replace(/^[-\s:·–—]+|[-\s:·–—]+$/g, '')
    const normalized = words(title)
    const label = labels.find(([pattern]) => pattern.test(normalized))
    const name = normalized
      .replace(label?.[0] ?? '', ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (label && !name) {
      heading = label[1]
      if (!pages) continue
    }
    // A heading can introduce unscored table rows. Incidental numbers in the
    // commentary (slide counts, practical exercises, etc.) are not rows.
    const exact = topics.filter((t) => t.name === name)
    const row = pages?.index === 0 && (pages[2] || /^\D/.test(pages[0]))
    const inherited = row || (!pages && exact.length) ? heading : undefined
    const score = rating ? Number(rating[1]) : (label?.[1] ?? inherited)
    if (score === undefined) continue
    if (
      ratings.length > 1 ||
      (!rating && /\bnon\b/.test(name)) ||
      !Number.isInteger(score) ||
      score < 1 ||
      score > 10 ||
      (pages && (!allowPages || from < 1 || to < from))
    ) {
      unmatched.push(line)
      continue
    }

    // Resolve the name first. Conflicting page numbers must not redirect
    // a known title or acronym to an unrelated topic on those pages.
    const named = exact.length
      ? exact
      : topics.filter(
          (t) =>
            includes(t.name, name) || includes(name, t.name) || (name.length >= 2 && name === t.initials),
        )
    const pool = named.length ? named : topics
    const candidates = pages
      ? pool.filter((t) => t.pages.some(({ page }) => page >= from && page <= to))
      : named
    if (!candidates.length || (!pages && candidates.length > 1)) {
      unmatched.push(line)
      continue
    }
    const location = pages && (from === to ? 'Pagina ' + from : 'Pagine ' + from + '–' + to)
    const reason = [location, title].filter(Boolean).join(' · ').slice(0, 180)
    const width = pages ? to - from : 0
    for (const { id } of candidates) {
      // Prefer an explicit score, then a named topic, then the narrowest
      // interval. For a merged topic keep the most demanding tied cue.
      const current = best.get(id)
      if (current?.explicit === !!rating) {
        if (current.named && !named.length) continue
        if (
          current.named === !!named.length &&
          (current.width < width || (current.width === width && current.match.score >= score))
        )
          continue
      } else if (current?.explicit) continue
      best.set(id, { match: { id, score, reason }, explicit: !!rating, named: !!named.length, width })
    }
  }
  return { matches: [...best.values()].map(({ match }) => match), unmatched }
}
