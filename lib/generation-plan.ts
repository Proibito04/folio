import { randomUUID } from 'node:crypto'
import { effectiveScope } from './scope'
import { teachingPage } from './source-eligibility'
import type { Course, Ref } from './types'
import type { Generation, Lang, PathModule, PathObjective, PathPart } from './path'
import type { ExerciseType, Slot } from './path-schema'

type Purpose = NonNullable<Slot['purpose']>

/** IDs, budgets and outcomes belong to Folio. A model only fills the planned slots. */
export function plannedSlot(
  course: Course,
  objective: PathObjective,
  lang: Lang,
  purpose: Purpose,
  type: ExerciseType,
  seconds: number,
  scenario = false,
): Slot {
  const { depth, required, revision } = effectiveScope(course, objective.id)
  const apply = depth !== 'concept' && objective.apply && scenario
  return {
    id: randomUUID(),
    objectiveId: objective.id,
    refs: objective.refs,
    scopeRevision: revision,
    depth,
    lang,
    purpose,
    type,
    ...(type === 'choice' && purpose !== 'inline'
      ? { choiceCount: seconds >= 210 ? 5 : seconds >= 150 ? 4 : 3 }
      : {}),
    seconds,
    required: !['reserve', 'consolidation'].includes(purpose),
    skill: apply ? 'apply' : 'explain',
    difficulty: depth === 'concept' || purpose === 'inline' || purpose === 'reserve' ? 1 : scenario ? 3 : 2,
    focus:
      required ||
      (depth === 'concept'
        ? 'Riconoscere lo scopo e un esempio'
        : apply
          ? 'Applicare il concetto a uno scenario'
          : 'Riconoscere e distinguere il concetto'),
  }
}

function excerpt(course: Course, refs: Ref[]) {
  return refs.find((ref) => {
    const page = teachingPage(course, ref)?.page
    return page && (page.text.trim() || page.details?.trim())
  })
}

function planPart(course: Course, module: PathModule, part: PathPart, lang: Lang) {
  const first = part.id === module.parts[0].id
  const concepts = part.objectives.filter((o) => effectiveScope(course, o.id).depth === 'concept')
  const exam = part.objectives.filter((o) => !concepts.includes(o))
  const slots: Slot[] = []
  const scenario = exam.find((o) => o.apply) ?? exam[0]
  // A chapter corresponds to the whole module, even when it has two readings.
  // Reserve its one standalone check before budgeting the exercises.
  if (first) slots.push(plannedSlot(course, scenario ?? concepts[0], lang, 'inline', 'choice', 30))

  const [structured, recognition, ...extra] = exam.filter((o) => o !== scenario)
  const compact = part.objectives.length > 4
  const owner = recognition ?? (structured?.apply ? structured : scenario) ?? concepts[0]
  const test: Slot = {
    ...plannedSlot(course, owner, lang, 'core', 'choice', 240, compact || !!recognition),
    choiceCount: 10,
  }
  if (compact) {
    // Older outlines can have six objectives. The test covers one of them
    // and each remaining objective gets a short check of its own.
    slots.push(test)
    for (const o of part.objectives)
      if (o !== owner) slots.push(plannedSlot(course, o, lang, 'core', 'choice', 60, true))
  } else {
    if (scenario && (structured || !concepts.length))
      slots.push(
        plannedSlot(
          course,
          structured ?? scenario,
          lang,
          'core',
          first ? 'cloze' : 'match',
          part.objectives.length === 4 ? 60 : 90,
          !!structured,
        ),
      )
    slots.push(test)
    for (const o of extra) slots.push(plannedSlot(course, o, lang, 'core', 'choice', 60, true))
    if (scenario)
      slots.push(
        plannedSlot(
          course,
          scenario,
          lang,
          'core',
          first ? 'choiceJustify' : 'choice',
          first || part.objectives.length > 2 ? 120 : 210,
          true,
        ),
      )
    for (const o of concepts) if (o !== owner) slots.push(plannedSlot(course, o, lang, 'core', 'choice', 60))
  }
  const otherSeconds = slots.reduce((sum, s) => sum + (s === test ? 0 : s.seconds!), 0)
  test.seconds = Math.min(scenario ? 300 : 240, 540 - otherSeconds)
  if (test.seconds < 210) throw Error('Troppi obiettivi per una parte. Dividi il modulo e riprova.')

  // Order the whole part before assigning levels. Concept checks stay at
  // the foundation, followed by structured work, decisions and the recap.
  slots.sort((a, b) => a.difficulty - b.difficulty)
  const practice = slots.filter((s) => s.depth !== 'concept' && s.purpose !== 'inline')
  const hasFoundation = practice.length < slots.length
  practice.forEach((s, i) => {
    if (practice.length < 2) return
    const position = (i + Number(hasFoundation)) / (practice.length - 1 + Number(hasFoundation))
    s.difficulty = 1 + Math.round(2 * position)
  })

  if (scenario) {
    slots.push(plannedSlot(course, scenario, lang, 'recap', 'case', 360, true))
    if (module.parts.length > 1 && first)
      slots.push(plannedSlot(course, scenario, lang, 'consolidation', 'choice', 180, true))
    if (!first) {
      const a = module.parts[0].objectives.find(
        (o) => effectiveScope(course, o.id).depth !== 'concept' && excerpt(course, o.refs),
      )
      const b = exam.find((o) => excerpt(course, o.refs))
      if (a && b)
        slots.push({
          ...plannedSlot(course, b, lang, 'joint', 'case', 180, true),
          linkedObjectiveId: a.id,
          linkedRevision: effectiveScope(course, a.id).revision,
          refs: [excerpt(course, a.refs)!, excerpt(course, b.refs)!],
        })
    }
  }
  for (const objective of part.objectives) {
    slots.push(plannedSlot(course, objective, lang, 'reserve', 'choice', 60, true))
    // Preserve the fresh application variant. If the nine-minute core
    // couldn't also test explanation, a short review must make it possible.
    if (!slots.some((s) => s.objectiveId === objective.id && s.skill === 'explain'))
      slots.push(plannedSlot(course, objective, lang, 'reserve', 'choice', 60))
  }
  return slots
}

export function supplementalTests(course: Course, module: PathModule, part: PathPart, lang: Lang): Slot[] {
  return planPart(course, module, part, lang)
    .filter((s) => s.purpose === 'inline' || s.choiceCount === 10)
    .map((s) => ({ ...s, supplement: true }))
}

export function unchangedScope(course: Course, slot: Slot) {
  return (
    slot.scopeRevision === effectiveScope(course, slot.objectiveId).revision &&
    (!slot.linkedObjectiveId ||
      slot.linkedRevision === effectiveScope(course, slot.linkedObjectiveId).revision)
  )
}

export function planGeneration(course: Course, module: PathModule, lang: Lang): Generation {
  const slots = Object.fromEntries(
    module.parts.map((part) => {
      const previous = module.generation?.slots?.[part.id]
      const keep = previous?.length && previous.every((s) => unchangedScope(course, s))
      return [part.id, keep ? previous : planPart(course, module, part, lang)]
    }),
  )
  return { version: module.generation?.version ?? 4, lang, parts: module.parts.map((p) => p.id), slots }
}
