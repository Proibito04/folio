import { requiredStudy, studyAttempts, legacyExercises } from './session'
import { choiceItems, choiceSelections, selectedText } from './choices'
import { reconcile } from './materials'
import { reviewPriority, statusFor } from './planner'
import type { Attempt, Course, Objective, Ref, Response } from './types'
import type { Exercise, GradeOutput, LessonContent, ReasonedExercise, Slot } from './path-schema'

export type Role = 'teach' | 'exercises' | 'grade' | 'english' | 'selection'
export type Lang = 'it' | 'en'
/** The levels the Responses API accepts. The catalogue also lists some that only work in Codex. */
export const effortLevels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof effortLevels)[number]
export interface PathObjective {
  id: string
  title: string
  description: string
  apply: boolean
  refs: Ref[]
}
export interface PathPart {
  id: string
  title: string
  objectives: PathObjective[]
}
export interface Generation {
  version: 2 | 3 | 4
  slots?: Record<string, Slot[]>
  lang: Lang
  parts: string[]
}
export interface PathModule {
  /** One lecture may need several independent 50/90-minute study sessions. */
  lecture?: string
  generation?: Generation
  id: string
  title: string
  goal: string
  parts: PathPart[]
}
export interface StudyPath {
  /** When the student allowed Folio to send this course to the model. */
  consent?: string
  models: Partial<Record<Role, string>>
  /** How long the model reasons. Without a level, OpenAI uses the model's default. */
  efforts: Partial<Record<Role, Effort>>
  lang: Lang
  answerLang?: Lang
  exam: string
  covered: string[]
  skipped: { refs: Ref[]; reason: string }[]
  modules: PathModule[]
}
export interface PartContent {
  generation?: Generation
  lesson: LessonContent
  exercises: Exercise[]
  /** Derived for the current study plan only. Never written to the lesson archive. */
  pendingObjectives?: string[]
  /** How many page images the model could look at while writing. */
  images: number
}
export type Contents = Record<string, PartContent>
export interface Job {
  generation?: Generation
  kind: 'skeleton' | 'module'
  module?: string
  label: string
  started: number
  /** Waiting for another module to finish. */
  queued?: boolean
}
export interface JobError {
  /** Missing when the outline failed. */
  module?: string
  message: string
}

export const partMinutes = 50

export const pathObjectives = (path: StudyPath) =>
  path.modules.flatMap((m) => m.parts.flatMap((p) => p.objectives.map((o) => ({ ...o, module: m, part: p }))))

export function needsApproval(path: StudyPath, course: Course) {
  const known = new Set(course.objectives.filter((o) => o.guided).map((o) => o.id))
  const wanted = pathObjectives(path)
  return wanted.length > 0 && (wanted.length !== known.size || wanted.some((o) => !known.has(o.id)))
}

// Approving a path replaces the per-slide objectives. Past answers and
// anything the student added by hand stay.
export function approve(course: Course, path: StudyPath): Course {
  const existing = new Map(course.objectives.map((o) => [o.id, o]))
  const guided = pathObjectives(path).map((o): Objective => ({
    id: o.id,
    title: o.title,
    description: o.description,
    minutes: Math.max(1, Math.round(partMinutes / o.part.objectives.length)),
    prerequisites: [],
    refs: o.refs,
    bothSkills: o.apply,
    ...existing.get(o.id),
    chapter: o.module.title,
    lecture: o.module.lecture,
    manualMinutes: true,
    guided: true,
  }))
  const manual = course.objectives.filter((o) => !o.guided && (course.guided || o.include))
  return reconcile({ ...course, guided: true, objectives: [...guided, ...manual] })
}

export const isReasoned = (e: Exercise): e is ReasonedExercise => 'criteria' in e

/** Legacy cursor order. New sessions use the frozen buildPlan result. */
export type Step = { kind: 'read'; part: string } | { kind: 'exercise'; exercise: Exercise }
export function stepsFor(parts: string[], contents: Contents): Step[] {
  const ready = parts.filter((id) => contents[id])
  return [
    ...ready.map((part): Step => ({ kind: 'read', part })),
    ...ready.flatMap((part) =>
      legacyExercises(contents[part]).map((exercise): Step => ({ kind: 'exercise', exercise })),
    ),
  ]
}

export function partProgress(part: string, contents: Contents, course: Course) {
  const practice = contents[part]?.exercises.filter(requiredStudy) ?? []
  const answered = new Set(studyAttempts(course).map((a) => a.exerciseId))
  const done = practice.filter((e) => answered.has(e.id)).length
  return { done, total: practice.length, complete: practice.length > 0 && done === practice.length }
}

/** An open gap is visible straight away, even if its first review is tomorrow. */
export function partReviewDay(part: PathPart, course: Course, today: string) {
  return part.objectives
    .map((o) => statusFor(course, o.id, today))
    .filter((s) => s.attempted && (s.due <= today || s.mistake || s.partial))
    .map((s) => s.due)
    .sort()
    .at(0)
}

// Today, the path and the budgeted review planner use the same ordering.
export function dueObjectives(course: Course, today: string) {
  return course.objectives
    .filter((o) => o.guided)
    .map((objective) => ({ objective, status: statusFor(course, objective.id, today) }))
    .filter(({ status }) => status.attempted && status.due <= today)
    .sort(
      (a, b) =>
        reviewPriority(a.status) - reviewPriority(b.status) || a.status.due.localeCompare(b.status.due),
    )
}
/** The latest unresolved mistake for each objective. */
export function openGaps(course: Course, today: string) {
  return course.objectives
    .filter((o) => o.guided)
    .flatMap((objective) => {
      const status = statusFor(course, objective.id, today)
      if (!status.mistake && !status.partial) return []
      return [{ objective, status, gap: status.weakest?.gap || objective.description || objective.title }]
    })
    .sort((a, b) => reviewPriority(a.status) - reviewPriority(b.status))
}

// Grading that needs no model.
const plain = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

function typo(a: string, b: string) {
  // One slip in a long word is a spelling mistake. The first letter must match
  // so that "symmetric" is never accepted for "asymmetric".
  if (a[0] !== b[0] || Math.min(a.length, b.length) < 6 || /\d/.test(a + b)) return false
  if (Math.abs(a.length - b.length) > 1) return false
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return Math.max(a.length, b.length) - start - end <= 1
}
export function gapMatches(gap: { answer: string; accept: string[] }, value: string) {
  const given = plain(value)
  if (!given) return false
  return [gap.answer, ...gap.accept].map(plain).some((want) => want === given || typo(want, given))
}

export type Result = Attempt['result']

function gradeOptions(options: { correct: boolean }[], selected: number[] = []): Result {
  const chosen = new Set(selected)
  if (
    !chosen.size ||
    chosen.size !== selected.length ||
    selected.some((i) => !Number.isInteger(i) || !options[i])
  )
    return 'incorrect'
  const hits = options.filter((o, i) => o.correct && chosen.has(i)).length
  const wrong = chosen.size - hits
  const all = hits === options.filter((o) => o.correct).length
  return all && !wrong ? 'correct' : hits > wrong ? 'partial' : 'incorrect'
}

export function autoGrade(e: Exercise, response: Response): { result: Result; right: boolean[] } {
  if (e.type === 'choice') {
    if (e.followUps) {
      const items = choiceItems(e)
      const answers = choiceSelections(response, items.length)
      const scores = items.map((item, i) => gradeOptions(item.options, answers[i]))
      const right = scores.map((s) => s === 'correct')
      return {
        result: right.every(Boolean)
          ? 'correct'
          : scores.some((s) => s !== 'incorrect')
            ? 'partial'
            : 'incorrect',
        right,
      }
    }
    const chosen = new Set(response.selected)
    return {
      result: gradeOptions(e.options, response.selected),
      right: e.options.map((o, i) => o.correct === chosen.has(i)),
    }
  }
  const texts = response.texts ?? []
  if (e.type === 'order') {
    // Partial when moving a single step would fix the sequence.
    const positions = texts.map((t) => e.steps.indexOf(t))
    const longest: number[] = []
    positions.forEach((p, i) => {
      longest[i] = 1 + Math.max(0, ...positions.slice(0, i).map((q, j) => (q < p ? longest[j] : 0)))
    })
    const kept = Math.max(0, ...longest)
    return {
      result: kept === e.steps.length ? 'correct' : kept === e.steps.length - 1 ? 'partial' : 'incorrect',
      right: e.steps.map((step, i) => texts[i] === step),
    }
  }
  const right =
    e.type === 'cloze'
      ? e.gaps.map((gap, i) => gapMatches(gap, texts[i] ?? ''))
      : e.type === 'match'
        ? e.pairs.map((pair, i) => texts[i] === pair.right)
        : []
  const count = right.filter(Boolean).length
  return {
    result: !right.length
      ? 'ungraded'
      : count === right.length
        ? 'correct'
        : count >= right.length / 2
          ? 'partial'
          : 'incorrect',
    right,
  }
}

// The model judges each criterion. The verdict follows from those judgements,
// so the same evaluation always gives the same result.
export function verdict(e: ReasonedExercise, grade: GradeOutput, truth?: boolean, selected?: number): Result {
  if (e.type === 'choiceJustify' && (selected === undefined || !e.options[selected]?.correct))
    return 'incorrect'
  if (e.type === 'truefalse' && truth !== e.answer) return 'incorrect'
  if (!grade.gradable) return 'ungraded'
  const met = e.criteria.map((_, i) => grade.criteria.find((c) => c.id === 'C' + (i + 1))?.met ?? 'no')
  const score = met.reduce((sum, m) => sum + (m === 'yes' ? 1 : m === 'partial' ? 0.5 : 0), 0) / met.length
  if (score === 1) return 'correct'
  return score >= 0.3 || e.type === 'truefalse' || e.type === 'choiceJustify' ? 'partial' : 'incorrect'
}

/** The answer as text, for history and for the model. */
export function answerText(e: Exercise, response: Response, draft: string) {
  if (e.type === 'choiceJustify')
    return [e.options[response.selected?.[0] ?? -1]?.text, draft.trim()].filter(Boolean).join(' · ')
  if (e.type === 'choice') return selectedText(e, response, 'text')
  if (e.type === 'match')
    return e.pairs.map((p, i) => p.left + ' → ' + (response.texts?.[i] || '—')).join('\n')
  if (e.type === 'order') return (response.texts ?? []).map((t, i) => i + 1 + '. ' + t).join('\n')
  if (e.type === 'cloze') return (response.texts ?? []).join(' · ')
  if (e.type === 'truefalse') return (response.truth ? 'Vero' : 'Falso') + '. ' + draft.trim()
  return draft.trim()
}

/** Stable shuffle, so a list does not move while the student is working on it. */
export function shuffled<T>(items: T[], seed: string): T[] {
  let hash = 2166136261
  const next = () => {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) + 0x9e3779b9
    return (hash >>> 0) / 2 ** 32
  }
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  // Showing the solution already in order would give the answer away.
  if (result.length > 1 && result.every((item, i) => item === items[i])) result.push(result.shift()!)
  return result
}
