import type { Contents, PartContent, PathObjective, PathPart } from './path'
import type { Exercise } from './path-schema'
import type { Attempt, Course, Ref } from './types'
import { eligiblePage, eligibleQuestion, eligibleSource } from './source-eligibility'
import { choiceItems } from './choices'

export const levels = { concept: 'Solo concetti', exam: 'Da esame', advanced: 'Approfondito' }
export type DepthLevel = keyof typeof levels
export function suggestedLevel(score: number): DepthLevel {
  return score >= 9 ? 'advanced' : score >= 7 ? 'exam' : 'concept'
}
export const detailNames = {
  codes: 'Codici e numeri delle norme',
  lists: 'Elenchi a memoria',
  versions: 'Versioni',
  verbatim: 'Definizioni alla lettera',
  values: 'Valori numerici esatti',
}
export type Detail = keyof typeof detailNames
export interface Scope {
  depth: DepthLevel
  excluded: Detail[]
  required: string
}
interface Preference extends Scope {
  title: string
  refs: Ref[]
  explicit: boolean
  /** Item ids set aside at the last change. This lets the planner check
   * historical evidence without loading entire lessons. */
  retired: string[]
  flagged: string[]
}
interface Settings {
  objectives: Record<string, Preference>
  /** Scores alone do not change requirements or invalidate a generated exercise. */
  importance?: Record<string, number>
  parts: Record<string, Scope>
  reports: { exerciseId: string; objectiveId?: string; note: string }[]
}
export interface ScopeState extends Settings {
  version: 1
  revisions: Record<string, number>
  undo?: { label: string; previous: Settings; ids: string[] }
}

export const standardScope: Scope = { depth: 'exam', excluded: [], required: '' }
const details = Object.keys(detailNames) as Detail[]

/** Only this reduced view is used in prompts. Reports and earlier settings stay private. */
export function effectiveScope(course: Course, objectiveId: string) {
  const { depth, required, excluded } = course.scopes?.objectives[objectiveId] ?? standardScope
  return {
    depth,
    required,
    excluded: depth === 'concept' ? details : excluded,
    revision: course.scopes?.revisions[objectiveId] ?? 0,
  }
}

// The replacement remains part of history after undo. Remember the
// requirement it satisfied, independently of the monotonic revision.
export function scopeSignature(course: Course, id: string) {
  const { depth, excluded, required } = effectiveScope(course, id)
  const flags = course.scopes?.objectives[id]?.flagged ?? []
  const reported = course.scopes?.reports.filter((r) => r.objectiveId === id).map((r) => r.exerciseId) ?? []
  return JSON.stringify([depth, [...excluded].sort(), required, flags, reported])
}

export function requiresApplication(course: Course, id: string) {
  return (
    effectiveScope(course, id).depth !== 'concept' && !!course.objectives.find((o) => o.id === id)?.bothSkills
  )
}

const code = /\b(?:(?:ISO(?:\s*\/\s*IEC)?|IEC|RFC|IEEE|NIST(?:\s+SP)?)\s*[-:]?\s*\d[\d.\-]*|27\d{3})\b/i
// Distinguish "what does the framework do?" from a direct or indirect
// mapping. A source number supplied in the scenario is not a tested fact.
const prompts: Record<Detail, RegExp> = {
  codes:
    /\b(?:numbered standards?|standard (?:numbers?|codes?|identifiers?)|numer[oi] (?:dell[ae] |di )?(?:norm[ae]|standard)|codic[ei] (?:iso|dell[ae] norm[ae])|(?:which|what|quale|quali) (?:numbered |numero di |norma |specific )?(?:standard|norma|iso|rfc|codice)\b|(?:match|identify|recall|abbina\w*|associa\w*|ricorda\w*|indica\w*) .{0,55}\b(?:iso|norme|standards?|codic[ei]|rfc|numero)\b)/i,
  lists:
    /\b(?:enumerate|list (?:all|the)|name (?:all|the)|elenc\w*|lista completa|tutt[ei] (?:gli|i|le) (?:enti|nomi|elementi|fasi|organizzazioni))\b/i,
  versions:
    /\b(?:versions?|version[ei]|release)\s+(?:\d|of|di|esatt)|\bv\d+\.\d+|\b(?:which|quale) (?:release|versione?)\b/i,
  verbatim:
    /\b(?:verbatim|word for word|exact wording|alla lettera|testual\w*|parola per parola|definizione esatta)\b/i,
  values:
    /\b(?:how many|exact (?:value|date|number)|quant[ei]|valore esatto|numero esatto|in che anno)\b|\d+\s*(?:%|bit\b|bytes?\b|[KMGT]B\b)/i,
}

// A number already provided to identify the topic is contextual. A prompt
// asking for the number, a mapping or an exception still takes precedence.
const purposeOnly = (text: string) =>
  /\b(?:purpose|function|a cosa serve|scopo|funzione|obiettivo|why|perché)\b/i.test(text) &&
  !prompts.codes.test(text) &&
  !/\b(?:memorize|recall|remember|citare|memorizzare|ricordare)\b/i.test(text)
const reliesOnCode = (text: string) => code.test(text) && !purposeOnly(text)
function dependencies(e: Exercise, declared = e.details) {
  const choices = e.type === 'choice' ? choiceItems(e) : e.type === 'choiceJustify' ? [e] : []
  const key =
    'options' in e
      ? choices.flatMap((item) => item.options.map((o) => o.text))
      : e.type === 'match'
        ? e.pairs.flatMap((p) => [p.left, p.right])
        : e.type === 'order'
          ? e.steps
          : e.type === 'cloze'
            ? [e.text, ...e.gaps.flatMap((g) => [g.answer, ...g.accept])]
            : []
  const rubric = 'criteria' in e ? [...e.criteria, e.model, e.modelEn ?? '', e.questionEn ?? ''] : []
  const feedback = choices.flatMap((item) => item.options.map((o) => o.why))
  const requirements = [
    e.knowledge ?? e.focus,
    e.question,
    ...choices.slice(1).map((item) => item.question),
    e.hint,
    e.explanation,
    ...key,
    ...rubric,
    ...feedback,
  ].filter((s): s is string => !!s)
  const found = new Set(declared)
  for (const d of details) if (requirements.some((s) => prompts[d].test(s))) found.add(d)
  if (
    key.some((s) => code.test(s)) ||
    rubric.some(reliesOnCode) ||
    feedback.some(reliesOnCode) ||
    reliesOnCode(e.explanation) ||
    (e.type === 'error' && code.test([e.context, e.contextEn, e.question].join(' '))) ||
    (e.type === 'truefalse' && code.test(e.question)) ||
    (e.type === 'cloze' && /\b(?:ISO(?:\s*\/\s*IEC)?|IEC|RFC|IEEE)\s*_{3,}/i.test(e.text))
  )
    found.add('codes')
  if (key.some((s) => /^\s*\d+(?:[.,]\d+)?\s*$/.test(s))) found.add('values')
  return found
}

export function suggestedDetail(e: Exercise): Detail {
  const found = dependencies(e)
  return code.test([e.context, e.question, e.focus].join(' ')) || found.has('codes')
    ? 'codes'
    : ([...found][0] ?? (e.type === 'match' || e.type === 'order' ? 'lists' : 'verbatim'))
}

function accepts(course: Course, id: string, exercise: Exercise, needs: Set<Detail>, tested: Set<Detail>) {
  const pref = course.scopes?.objectives[id]
  if (pref?.flagged.includes(exercise.id)) return false
  if (exercise.depth === 'concept' && pref?.depth !== 'concept') return false
  // A legacy course without an override must keep all its original work.
  if (!pref && !exercise.knowledge) return true
  const scope = effectiveScope(course, id)
  if (scope.excluded.some((d) => needs.has(d))) return false
  // Skill and difficulty cannot establish an advanced outcome. The slot
  // records the exact approved target used when the item was requested.
  if (exercise.linkedObjectiveId === id) {
    if ((scope.depth === 'advanced' || scope.required) && exercise.linkedRevision !== scope.revision)
      return false
  } else {
    if (scope.depth === 'advanced' && exercise.depth !== 'advanced') return false
    if (scope.required && exercise.focus !== scope.required && !exercise.knowledge?.includes(scope.required))
      return false
  }
  if (scope.depth === 'concept') {
    if (exercise.purpose === 'inline' && exercise.depth !== 'concept' && !exercise.choiceCount) return false
    // A concept test is ten short recognition questions. Longer exam sets
    // must not survive a change to concept depth.
    const conceptTest = exercise.depth === 'concept' && exercise.choiceCount === 10
    if (exercise.skill !== 'explain' || (exercise.seconds ?? 60) > (conceptTest ? 240 : 60)) return false
    if (exercise.type !== 'choice' && !(exercise.type === 'cloze' && exercise.gaps.length === 1)) return false
    if (['joint', 'recap', 'consolidation'].includes(exercise.purpose ?? '')) return false
  }
  // Names in an approved goal alone do not mandate verbatim recall.
  // A model may also label a protocol number as a code. Unless the student
  // excluded codes, rely on the standard numbers actually found in the text.
  if (exercise.knowledge && (tested.has('codes') || needs.has('verbatim'))) {
    const goal = course.objectives.find((o) => o.id === id)?.description ?? ''
    if (
      !/\b(?:memorize|memorizzare|recite|citare|verbatim|a memoria|recall|ricordare)\b/i.test(
        goal + ' ' + scope.required,
      )
    )
      return false
  }
  if (exercise.knowledge && scope.depth === 'exam' && needs.has('values')) {
    const goal = course.objectives.find((o) => o.id === id)
    if (
      !scope.required &&
      !/\d|quant|val[uo]|calcul|calcol/i.test([goal?.description, goal?.title].join(' '))
    )
      return false
  }
  return true
}

export function compatible(course: Course, exercise: Exercise): boolean {
  if (course.scopes?.reports.some((r) => r.exerciseId === exercise.id)) return false
  if (exercise.refs.some((r) => !eligiblePage(course, r))) return false
  const needs = dependencies(exercise)
  const tested = dependencies(exercise, [])
  return (
    accepts(course, exercise.objectiveId, exercise, needs, tested) &&
    (!exercise.linkedObjectiveId || accepts(course, exercise.linkedObjectiveId, exercise, needs, tested))
  )
}

export function compatibleAttempt(course: Course, attempt: Attempt) {
  if (attempt.linkedObjectiveId) return false
  if (attempt.refs?.some((r) => !eligiblePage(course, r))) return false
  const id = attempt.exerciseId
  if (id && course.scopes?.reports.some((r) => r.exerciseId === id)) return false
  const pref = course.scopes?.objectives[attempt.objectiveId]
  if (attempt.depth === 'concept' && pref?.depth !== 'concept') return false
  if (!pref) return true
  if (id && pref.retired.includes(id)) return false
  const scope = effectiveScope(course, attempt.objectiveId)
  if (scope.depth === 'concept' && attempt.skill !== 'explain') return false
  if (scope.depth === 'advanced' && attempt.depth !== 'advanced') return false
  if (
    scope.required &&
    attempt.requiredOutcome !== scope.required &&
    !attempt.knowledge?.includes(scope.required)
  )
    return false
  // For old data whose exercise record is no longer available, judge what
  // was requested, never an optional detail the learner happened to include.
  const text = [
    attempt.question,
    attempt.knowledge,
    attempt.gap,
    ...(attempt.review?.criteria.map((c) => c.text) ?? []),
  ].join(' ')
  return !scope.excluded.some(
    (d) =>
      attempt.details?.includes(d) ||
      prompts[d].test(text) ||
      (d === 'codes' && reliesOnCode(text) && !attempt.knowledge),
  )
}

function snapshot(course: Course): Settings {
  const { objectives = {}, parts = {}, reports = [], importance } = course.scopes ?? {}
  return { objectives, parts, reports, importance }
}

function revised(course: Course, settings: Settings, ids: string[], label?: string): Course {
  const revisions = { ...course.scopes?.revisions }
  for (const id of ids) revisions[id] = (revisions[id] ?? 0) + 1
  return {
    ...course,
    scopes: {
      ...settings,
      version: 1,
      revisions,
      undo: label ? { previous: snapshot(course), ids, label } : undefined,
    },
  }
}

type Topic = Pick<PathObjective, 'id' | 'title' | 'refs'>
interface Edit {
  topic: Topic
  scope?: Scope
  score?: number | null
  inherit?: boolean
  flag?: string
}

/** Apply one approval as a single undo checkpoint, including score-only edits. */
function applyEdits(
  course: Course,
  contents: Contents,
  edits: Edit[],
  label: string,
  parts = course.scopes?.parts ?? {},
): Course {
  const settings = snapshot(course)
  settings.parts = parts
  settings.objectives = { ...settings.objectives }
  const importance = { ...settings.importance }
  const changed = new Set<string>()
  for (const {
    topic: { id, title, refs },
    scope: choice,
    score,
    inherit,
    flag,
  } of edits) {
    if (score !== undefined) {
      if (score === null) delete importance[id]
      else importance[id] = score
      settings.importance = importance
    }
    if (!choice) continue
    changed.add(id)
    const previous = settings.objectives[id]
    const keepFlags =
      !!previous &&
      previous.excluded.every((d) => choice.excluded.includes(d)) &&
      (previous.depth !== 'concept' || choice.depth === 'concept')
    const flagged = [...new Set([...(keepFlags ? previous.flagged : []), ...(flag ? [flag] : [])])]
    settings.objectives[id] = { ...choice, title, refs, flagged, explicit: !inherit, retired: [] }
  }
  const next = revised(course, settings, [...changed], label)
  for (const content of Object.values(contents)) {
    for (const exercise of content.exercises) {
      if (changed.has(exercise.objectiveId) && !compatible(next, exercise))
        settings.objectives[exercise.objectiveId].retired.push(exercise.id)
    }
  }
  return next
}

/** An inherited part preset never overwrites an explicit preference. */
export function changeScope(
  course: Course,
  contents: Contents,
  target: PathPart | Topic,
  choice: Scope,
  flag?: string,
  inherit = false,
): Course {
  if (!('objectives' in target))
    return changeTopic(course, contents, { topic: target, scope: choice, flag, inherit })
  const edits = target.objectives
    .filter((o) => !course.scopes?.objectives[o.id]?.explicit)
    .map((topic) => ({ topic, scope: choice, flag, inherit: true }))
  return applyEdits(course, contents, edits, target.title, { ...course.scopes?.parts, [target.id]: choice })
}

export function changeTopic(course: Course, contents: Contents, edit: Edit) {
  return applyEdits(course, contents, [edit], edit.topic.title)
}

export function applyPriorities(
  course: Course,
  contents: Contents,
  choices: { topic: Topic; score: number; depth: DepthLevel }[],
) {
  const edits: Edit[] = []
  for (const { topic, score, depth } of choices) {
    const current = course.scopes?.objectives[topic.id] ?? standardScope
    if (current.depth === depth && course.scopes?.importance?.[topic.id] === score) continue
    edits.push({
      topic,
      score,
      scope:
        current.depth === depth
          ? undefined
          : { depth, required: current.required, excluded: current.excluded },
    })
  }
  if (!edits.length) return course
  const count = edits.length === 1 ? '1 argomento' : edits.length + ' argomenti'
  return applyEdits(course, contents, edits, 'Priorità d’esame · ' + count)
}

export function reportError(course: Course, exercise: Exercise, note: string) {
  const settings = snapshot(course)
  settings.reports = [
    ...settings.reports,
    { exerciseId: exercise.id, objectiveId: exercise.objectiveId, note: note.trim().slice(0, 400) },
  ]
  return revised(course, settings, [exercise.objectiveId], 'Segnalazione salvata sul dispositivo')
}

export function undoScope(course: Course) {
  const undo = course.scopes?.undo
  return undo ? revised(course, undo.previous, undo.ids) : course
}

export function chapterCheck(content: PartContent, exercise: Exercise) {
  return exercise.quick && !exercise.choiceCount && (exercise.supplement || content.generation?.version === 4)
}

/** Use the active view. A retired or reported test can be replaced without
 * regenerating an otherwise compatible chapter check, and vice versa. */
export function practiceNeeds(content: PartContent, first: boolean) {
  return {
    test: !content.exercises.some((e) => e.choiceCount === 10),
    inline: first && !content.exercises.some((e) => chapterCheck(content, e)),
  }
}

/** Restore only checks that belonged to this lesson. Upgrading a legacy
 * lesson to the new test format is a separate, explicit action. */
export function practiceGaps(
  course: Course,
  part: PathPart,
  first: boolean,
  raw: Contents,
  active: Contents,
) {
  const saved = raw[part.id]
  if (!saved) return
  const needs = practiceNeeds(active[part.id], first)
  const test = needs.test && saved.exercises.some((e) => e.choiceCount === 10)
  const inline = needs.inline && saved.exercises.some((e) => chapterCheck(saved, e))
  const objectives = missingObjectives(course, part, active)
  if (test || inline || objectives.length) return { test, inline, objectives }
}

function coversObjective(course: Course, content: PartContent, e: Exercise, apply: boolean) {
  return (
    !chapterCheck(content, e) &&
    (!e.purpose || e.purpose === 'core' || e.purpose === 'inline') &&
    (effectiveScope(course, e.objectiveId).depth === 'concept' ||
      ((e.required ?? !e.quick) && (!apply || e.skill === 'apply')))
  )
}

/** Produce an active view only. Keep the saved bodies, answer indexes and
 * the complete reading available for history, details and undo. */
export function scopedContents(course: Course, contents: Contents): Contents {
  return Object.fromEntries(
    Object.entries(contents).map(([id, content]) => {
      // Prefer the original on undo, retaining block indexes for annotations.
      const updated = content.exercises.some((e) => e.supplement)
      const eligible = content.exercises.filter((e) => compatible(course, e))
      const test = eligible.find((e) => e.choiceCount === 10)
      const check = eligible.find((e) => chapterCheck(content, e))
      const allowed = eligible.filter(
        (e) => (e.choiceCount !== 10 || e === test) && (!updated || !e.quick || e === check),
      )
      const covered = new Set(
        allowed
          .filter(
            (e) =>
              !e.replacementFor &&
              coversObjective(course, content, e, requiresApplication(course, e.objectiveId)),
          )
          .map((e) => e.objectiveId),
      )
      const selected = new Set<string>()
      const exercises = allowed.flatMap((e) => {
        if (
          e.replacementFor &&
          covered.has(e.objectiveId) &&
          e.replacementFor !== scopeSignature(course, e.objectiveId)
        )
          return []
        if (
          e.supplement ||
          e.purpose === 'reserve' ||
          effectiveScope(course, e.objectiveId).depth !== 'concept'
        )
          return [e]
        // The standalone reading check does not use up the practice slot.
        if (e.purpose === 'inline' && e.depth === 'concept' && !e.choiceCount) return [e]
        if (selected.has(e.objectiveId)) return []
        selected.add(e.objectiveId)
        return [{ ...e, depth: 'concept' as const, required: true, seconds: e.seconds ?? 60 }]
      })
      const ids = new Set(exercises.map((e) => e.id))
      const lesson = {
        ...content.lesson,
        practice: content.lesson.practice.filter((slot) => ids.has(slot.id)),
        // Keep original block indexes for notes, even when a check is retired.
      }
      // Remember the original objectives even if the new depth filtered out
      // every exercise. Both a new session and a live edit need these steps.
      const pendingObjectives = [...new Set(content.exercises.map((e) => e.objectiveId))].filter(
        (objectiveId) =>
          !exercises.some(
            (e) =>
              e.objectiveId === objectiveId &&
              coversObjective(course, content, e, requiresApplication(course, objectiveId)),
          ),
      )
      return [id, { ...content, exercises, lesson, pendingObjectives }]
    }),
  )
}

export function missingObjectives(course: Course, part: PathPart, contents: Contents): PathObjective[] {
  const content = contents[part.id]
  if (!content) return []
  const eligible = content.exercises.filter((e) => compatible(course, e))
  return part.objectives.filter(
    (o) => !eligible.some((e) => e.objectiveId === o.id && coversObjective(course, content, e, o.apply)),
  )
}

/** Suggestions are opt-in. Accept evidence only from a linked, approved
 * topic and never from a copy of a paper set aside for the mock exam. */
export function suggestDepth(course: Course, objective: PathObjective) {
  if (
    course.scopes?.objectives[objective.id] ||
    !course.objectives.some((o) => o.guided && o.id === objective.id)
  )
    return
  for (const source of course.sources) {
    if (!eligibleSource(course, source)) continue
    const examples =
      source.kind === 'syllabus'
        ? source.pages
            .filter((p) => objective.refs.some((r) => r.sourceId === source.id && r.page === p.number))
            .map((p) => ({ page: p.number, text: p.text }))
        : source.kind === 'exam'
          ? source.questions.filter(
              (q) => q.objectiveIds.includes(objective.id) && eligibleQuestion(course, source, q),
            )
          : []
    for (const { page, text } of examples) {
      if (!eligiblePage(course, { sourceId: source.id, page })) continue
      const depth: DepthLevel | undefined =
        /\b(multi-step|più passaggi|eccezioni|exceptions?|progett\w*|design)\b/i.test(text)
          ? 'advanced'
          : /\b(solo (?:lo )?scopo|panoramica|overview|purpose only|riconoscere)\b/i.test(text)
            ? 'concept'
            : /\b(apply|appli\w*|spieg\w*|explain|giustific\w*|justify|compare)\b/i.test(text)
              ? 'exam'
              : undefined
      if (depth)
        return { depth, name: source.name, ref: { sourceId: source.id, page }, text: text.slice(0, 180) }
    }
  }
}

export function previewScope(title: string, scope: Scope) {
  const iso = /\b(iso|isms)\b/i.test(title) && (scope.excluded.includes('codes') || scope.depth === 'concept')
  const outcome =
    scope.required ||
    (iso
      ? 'spiegare a cosa serve un ISMS'
      : scope.depth === 'concept'
        ? 'spiegare lo scopo e riconoscere un esempio'
        : scope.depth === 'advanced'
          ? 'risolvere un caso in più passaggi o motivare un’eccezione'
          : 'spiegare il concetto e applicarlo quando richiesto')
  const extras = scope.excluded.map((d) => detailNames[d].toLowerCase())
  return [
    'Devi saper ' + outcome,
    iso
      ? 'Puoi consultare i numeri delle norme senza impararli a memoria'
      : scope.depth === 'concept'
        ? 'Puoi consultare elenchi, numeri e definizioni esatte.'
        : extras.length
          ? 'Puoi consultare ' + extras.join(', ') + '.'
          : 'Puoi consultare i dettagli che non servono alla risposta.',
  ]
}

/** Preserve block indexes so a note still points to the original passage.
 * Older, untagged blocks shared with an exam-level topic stay visible. */
export function optionalBlocks(course: Course, part: PathPart, content: PartContent) {
  const hidden = new Set<number>()
  const seen = new Set<string>()
  const scopes = part.objectives.map((o) => effectiveScope(course, o.id))
  content.lesson.blocks.forEach((b, i) => {
    if (b.type === 'check') return
    const relevant = b.objectiveId ? [effectiveScope(course, b.objectiveId)] : scopes
    if (!relevant.length) return
    const text = JSON.stringify(b, (key, value) =>
      ['refs', 'objectiveId'].includes(key) ? undefined : value,
    )
    if (
      relevant.every((s) =>
        s.excluded.some((d) => prompts[d].test(text) || (d === 'codes' && code.test(text))),
      )
    ) {
      hidden.add(i)
      return
    }
    if (!relevant.every((s) => s.depth === 'concept')) return
    // The original practice slots retain the depth used when writing the lesson.
    // Keep an exam illustration optional if the student narrows the topic later.
    if (b.type === 'figure') {
      if (!content.lesson.practice.some((s) => s.objectiveId === b.objectiveId && s.depth === 'concept'))
        hidden.add(i)
      return
    }
    const key = (b.objectiveId ?? part.id) + ':' + (b.type === 'example' ? 'example' : 'concept')
    if (seen.has(key) || !['example', 'definition', 'text'].includes(b.type)) hidden.add(i)
    else seen.add(key)
  })
  return hidden
}

// Review uses the entire pool, including compatible items beyond the study quota.
export function reviewEligible(course: Course, e: Exercise) {
  return !e.linkedObjectiveId && e.purpose !== 'joint' && compatible(course, e)
}
