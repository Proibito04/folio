import { matches as matchesTitle, terms } from './materials'
import { pathObjectives, type StudyPath } from './path'
import { examPapers } from './planner'
import { eligibleQuestion } from './source-eligibility'
import type { Course } from './types'

// An explicit abbreviation ("Security Policy Database (SPD)") or one member of
// a list ("AH ed ESP") can occur on its own. Don't split phrases like "SSL VPN".
function titleKeys(title: string) {
  const abbreviation = /\(([A-Z][A-Z0-9]+)\)/g
  const names = title
    .split(/\s*(?:[,/&]|\b(?:ed?|o|and|or)\b)\s*/u)
    .map((name) => name.replace(/^.*\(([A-Z][A-Z0-9]+)\)$/, '$1'))
  const aliases = names.every((name) => /^[A-Z][A-Z0-9]+$/.test(name))
    ? names
    : Array.from(title.matchAll(abbreviation), (match) => match[1])
  // The outline may spell out a name like "Security Policy Database".
  const parts = title.split(/\s+/)
  if (parts.length >= 3 && parts.every((word) => /^[A-Z][a-z]+$/.test(word)))
    aliases.push(parts.map((word) => word[0]).join(''))
  return { aliases, words: terms(title.replace(abbreviation, ' ')) }
}

export function examPriorities(course: Course, path: StudyPath) {
  const exams = examPapers(course).flatMap((source) => {
    const questions = source.questions
      .filter((q) => eligibleQuestion(course, source, q) && /\p{L}/u.test(q.text))
      .map((q) => ({
        ...q,
        words: new Set(terms(q.text)),
        abbreviations: new Set(q.text.match(/\b[A-Z][A-Z0-9]+\b/g)),
      }))
    return questions.length ? [{ source, questions }] : []
  })
  const total = exams.length
  // Existing IDs may include manual links. Match titles too, since a draft
  // has its own IDs and must not be approved just to preview the evidence.
  const matches = pathObjectives(path).flatMap(({ id, title }) => {
    const { aliases, words } = titleKeys(title)
    const evidence = exams.flatMap(({ source, questions }) => {
      const match = questions.find(
        (q) =>
          q.objectiveIds.includes(id) ||
          matchesTitle(words, q.words) ||
          aliases.some((alias) => q.abbreviations.has(alias)),
      )
      return match ? [source.name + (source.pdf ? ' · p. ' : ' · ¶ ') + match.page] : []
    })
    if (!evidence.length) return []
    const score = Math.max(1, Math.round((10 * evidence.length) / total))
    const reason =
      evidence.length + ' su ' + total + (total === 1 ? ' appello' : ' appelli') + ' · ' + evidence[0]
    return [{ id, score, reason }]
  })
  return { matches, total }
}
