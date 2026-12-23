import {
  scopedContents,
  requiresApplication,
  compatibleAttempt,
  effectiveScope,
  reviewEligible,
} from './scope'
import type { Contents } from './path'
import { choiceItems } from './choices'
import type { Exercise } from './path-schema'
import type { Attempt, Course, Notebook, Place, PlanStep, Run } from './types'

export const visibleSteps = (plan: PlanStep[]) => plan.filter((s) => s.phase !== 'inline')
export function studySubmission(a: Attempt) {
  return !a.origin || a.origin === 'practice' || a.origin === 'inline'
}
export const studyAttempts = (course: Course) =>
  course.attempts.filter((a) => studySubmission(a) && compatibleAttempt(course, a))

export function questionStep(e: Exercise, part?: string, review = false): PlanStep {
  return {
    id: e.id,
    exerciseId: e.id,
    part,
    objectiveId: e.objectiveId,
    phase: review
      ? 'review'
      : e.purpose === 'recap' || e.purpose === 'joint'
        ? 'recap'
        : e.quick
          ? 'inline'
          : 'practice',
    required: review || (e.required ?? !e.quick),
    seconds: e.seconds ?? (e.quick ? 60 : 'criteria' in e ? 360 : 120),
  }
}

/** Build only at start or explicit reconciliation. No generated text or answers are copied into a checkpoint. */
export function buildPlan(
  parts: string[],
  minutes: number,
  contents: Contents,
  attempts: Attempt[],
  remaining = false,
): PlanStep[] {
  const answered = new Set(attempts.filter(studySubmission).map((a) => a.exerciseId))
  const ready = parts.filter((p) => contents[p])
  const full = ready.length === 2 && minutes === 90
  // A joint recap belongs to this run. If it cannot be sourced use the
  // eligible part's own recap once and explicitly identify its narrower scope.
  const recaps = ready.flatMap((part) =>
    contents[part].exercises
      .filter((e) => e.purpose === 'recap' || e.purpose === 'joint')
      .map((e) => ({ e, part })),
  )
  const recap =
    (full && recaps.find(({ e }) => e.purpose === 'joint')) ||
    recaps.findLast(({ e }) => e.purpose === 'recap')
  const plan: PlanStep[] = []
  let written = !!recap && !remaining
  let justified = false
  for (const [index, part] of ready.entries()) {
    const exercises = contents[part].exercises
    const core = exercises
      .filter((e) => !e.purpose || e.purpose === 'core' || e.purpose === 'inline')
      .sort((a, b) => a.difficulty - b.difficulty)
    const conceptOnly = core.length > 0 && core.every((e) => e.depth === 'concept')
    if (!remaining)
      plan.push({
        id: 'read:' + part,
        part,
        phase: 'read',
        required: true,
        seconds: conceptOnly ? Math.min(28, core.length * 3) * 60 : (full ? 28 : 35) * 60,
      })
    let budget = 540
    for (const e of core) {
      if (remaining && (!requiredStudy(e) || answered.has(e.id))) continue
      const step = questionStep(e, part)
      // A new plan may reuse an old bilingual lesson. Keep every item
      // addressable via remaining work, but never stack long answers.
      if (e.type === 'choiceJustify' && justified) continue
      if ('criteria' in e && e.type !== 'choiceJustify') {
        if (written) continue
        written = true
        step.seconds = full ? 180 : 360
      } else {
        if (step.seconds > budget) continue
        budget -= step.seconds
      }
      if (e.type === 'choiceJustify') justified = true
      if (remaining && step.phase === 'inline') step.phase = 'practice'
      plan.push(step)
    }
    if (full && !index && !remaining) {
      const consolidation = exercises.find((e) => e.purpose === 'consolidation')
      if (consolidation && !(written && !recap))
        plan.push({ ...questionStep(consolidation, part), seconds: 180, required: false })
      plan.push({ id: 'break', phase: 'break', seconds: 600, required: false })
    }
  }
  if (recap && !remaining)
    plan.push({
      ...questionStep(recap.e, recap.part),
      seconds: full ? 180 : 360,
      reason:
        recap.e.purpose === 'joint'
          ? 'Riepilogo delle due parti'
          : full
            ? 'Riepilogo della sola parte disponibile'
            : 'Riepilogo della parte',
    })
  else if (
    !remaining &&
    !written &&
    ready.length &&
    ready.every((p) => contents[p].exercises.some((e) => e.depth === 'concept'))
  )
    plan.push({ id: 'oral', phase: 'oral', required: false, seconds: 60 })
  return plan
}

export function pendingRecaps(book: Notebook, contents: Contents): PlanStep[] {
  const available = new Set(Object.values(contents).flatMap((c) => c.exercises.map((e) => e.id)))
  const pending = new Map<string, PlanStep>()
  const recorded = new Set<string>()
  for (const run of book.runs ?? []) {
    recorded.add(run.id)
    for (const step of run.steps) {
      if (step.phase !== 'recap' || !available.has(step.id)) continue
      if (run.missed.includes(step.id)) pending.set(step.id, step)
      else pending.delete(step.id)
    }
  }
  // Old notebooks can contain recap submissions without a corresponding run.
  for (const a of book.course.attempts)
    if (a.origin === 'recap' && a.exerciseId && !recorded.has(a.sessionId)) pending.delete(a.exerciseId)
  return Array.from(pending.values())
}
export function estimatePlan(plan: PlanStep[]) {
  return Math.ceil(plan.reduce((seconds, s) => seconds + s.seconds, 0) / 60)
}
export function startPlace(
  place: Place,
  contents: Contents,
  course: Course,
  minutes: number,
  remaining = false,
  now = Date.now(),
): Place {
  if (place.plan) return place
  const all = Object.values(contents).flatMap((c) => c.exercises)
  const plan =
    place.kind === 'study'
      ? buildPlan(place.parts, minutes, contents, studyAttempts(course), remaining)
      : place.exercises.flatMap((id) => {
          const e = all.find((e) => e.id === id)
          return e ? [questionStep(e, undefined, true)] : []
        })
  const full = plan.some((s) => s.phase === 'break')
  const next = {
    ...place,
    plan,
    remaining,
    minutes,
    startedAt: now,
    timing: {},
    deadline: minutes ? now + minutes * 60000 : undefined,
    breakAt: full ? now + 40 * 60000 : undefined,
    breakUntil: full ? now + 50 * 60000 : undefined,
  }
  return next
}

/** Exactly one bucket gets each delta, including feedback. Wall time never accrues here. */
export function checkpointPlace(place: Place, seconds: number): Place {
  const delta = Math.max(0, seconds - place.seconds)
  if (!delta) return place
  const id = place.inlineId ?? (place.plan && visibleSteps(place.plan)[place.step]?.id)
  return id
    ? { ...place, seconds, timing: { ...place.timing, [id]: (place.timing?.[id] ?? 0) + delta } }
    : { ...place, seconds }
}
export function closeRun(
  place: Place,
  attempts: Attempt[],
  day: string,
  seconds: number,
  status: Run['status'],
  now = Date.now(),
): Run {
  const { plan = [], timing = {} } = checkpointPlace(place, seconds)
  const inputs = activeInputs(place, plan)
  const assistedItems = Object.keys(inputs).filter(
    (id) => inputs[id].hint || inputs[id].consulted || inputs[id].solution,
  )
  const current = visibleSteps(plan)[place.step]?.exerciseId
  const exposedItems = [...new Set([...(place.exposedItems ?? []), ...(current ? [current] : [])])]
  const submitted = new Set(attempts.filter((a) => a.sessionId === place.id).map((a) => a.exerciseId))
  const unfinished = Object.fromEntries(Object.entries(inputs).filter(([id]) => !submitted.has(id)))
  return {
    id: place.id,
    kind: place.kind,
    ...(assistedItems.length ? { assistedItems } : {}),
    ...(exposedItems.length ? { exposedItems } : {}),
    ...(place.kind === 'study' && status !== 'interrupted' && Object.keys(unfinished).length
      ? { unfinished }
      : {}),
    day,
    status,
    ...(place.remaining
      ? { purpose: place.exercises.length ? ('baseline' as const) : ('remaining' as const) }
      : plan.length && plan.every((s) => s.phase === 'recap')
        ? { purpose: 'recap' as const }
        : {}),
    planned: place.remaining
      ? plan.reduce((seconds, step) => seconds + step.seconds, 0)
      : (place.minutes ?? 0) * 60,
    seconds,
    elapsed:
      place.startedAt === undefined
        ? seconds
        : Math.max(
            0,
            Math.floor(((place.elapsedBefore ?? 0) + (place.exitedAt ?? now) - place.startedAt) / 1000),
          ),
    steps: plan,
    timing,
    missed: plan
      .filter((s) => s.required && (s.phase === 'pending' || (s.exerciseId && !submitted.has(s.exerciseId))))
      .map((s) => s.id),
  }
}
function activeInputs(place: Place, plan: PlanStep[]) {
  const inputs = { ...place.inputs }
  const id = visibleSteps(plan)[place.step]?.exerciseId
  if (id && (place.draft !== undefined || place.consulted)) {
    inputs[id] = {
      ...inputs[id],
      ...(place.draft !== undefined ? { draft: place.draft } : {}),
      ...(place.consulted ? { consulted: true } : {}),
    }
  }
  return inputs
}

/** Restore only work that has not been submitted since it was saved. */
export function restoreDrafts(place: Place, book: Notebook): Place {
  if (place.kind !== 'study' || !place.plan || !book.runs) return place
  const inputs = { ...place.inputs }
  const completed = new Set(
    book.course.attempts.filter(studySubmission).map((a) => a.sessionId + ':' + a.exerciseId),
  )
  for (const step of place.plan) {
    const id = step.exerciseId
    if (!id || inputs[id]) continue
    for (let i = book.runs.length - 1; i >= 0; i--) {
      const run = book.runs[i]
      if (run.kind !== 'study') continue
      if (run.unfinished?.[id]) {
        inputs[id] = run.unfinished[id]
        break
      }
      if (completed.has(run.id + ':' + id)) break
    }
  }
  const id = visibleSteps(place.plan)[place.step]?.exerciseId
  return Object.keys(inputs).length ? { ...place, inputs, draft: id ? inputs[id]?.draft : undefined } : place
}
export function previouslyHelped(book: Notebook, day: string, id: string) {
  return (
    !!book.runs?.some((r) => r.day === day && r.assistedItems?.includes(id)) ||
    book.course.attempts.some(
      (a) => a.day === day && a.exerciseId === id && (a.assisted || a.previousAssistance),
    )
  )
}

export function itemIdentity(e: Exercise) {
  const normal = (t: string) =>
    t
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  if (e.type === 'choice' && e.followUps) {
    const items = choiceItems(e)
    return {
      fingerprint: items
        .map((item) => normal(item.question))
        .sort()
        .join('|'),
      answerSet: items
        .map((item) =>
          item.options
            .map((o) => normal(o.text))
            .sort()
            .join('|'),
        )
        .sort()
        .join('||'),
    }
  }
  const answers =
    'options' in e
      ? e.options.map((o) => o.text)
      : e.type === 'match'
        ? e.pairs.map((p) => p.left + ' ' + p.right)
        : e.type === 'order'
          ? e.steps
          : e.type === 'cloze'
            ? e.gaps.map((g) => g.answer)
            : []
  return {
    fingerprint: normal(e.question + (e.type === 'cloze' ? ' ' + e.text : '')),
    answerSet: answers.length ? answers.map(normal).sort().join('|') : undefined,
  }
}

export function legacyExercises(content: Contents[string]) {
  return content.exercises.filter(
    (e) => !e.quick && !['reserve', 'joint', 'consolidation'].includes(e.purpose ?? ''),
  )
}
function legacyPlan(place: Place, raw: Contents): PlanStep[] {
  if (place.kind === 'review') {
    const all = Object.values(raw).flatMap((c) => c.exercises)
    return place.exercises.flatMap((id) => {
      const e = all.find((e) => e.id === id)
      return e ? [questionStep(e, undefined, true)] : []
    })
  }
  const parts = place.parts.filter((id) => raw[id])
  return [
    ...parts.map((part): PlanStep => ({
      id: 'read:' + part,
      part,
      phase: 'read',
      seconds: 900,
      required: true,
    })),
    ...parts.flatMap((part) => legacyExercises(raw[part]).map((e) => questionStep(e, part))),
  ]
}

/** Re-evaluate only on a scope edit, explicit undo or arrival of a requested
 * replacement. Anchor the cursor and typed work to ids, even while retired. */
export function reconcilePlan(course: Course, place: Place, raw: Contents): Place {
  const contents = scopedContents(course, raw)
  const before = place.plan ?? legacyPlan(place, raw)
  const current = visibleSteps(before)[place.step]
  const inputs = activeInputs(place, before)
  const undo = !course.scopes?.undo && place.previousPlan
  let plan: PlanStep[]
  if (undo) plan = undo.plan
  else if (place.kind === 'review') {
    const allowed = new Map(
      Object.values(raw)
        .flatMap((c) => c.exercises)
        .filter((e) => reviewEligible(course, e))
        .map((e) => [e.id, e]),
    )
    const used = new Set<string>()
    plan = before.filter((s) => {
      const e = s.exerciseId && allowed.get(s.exerciseId)
      if (!e) return false
      if (effectiveScope(course, e.objectiveId).depth === 'concept') {
        if (used.has(e.objectiveId)) return false
        used.add(e.objectiveId)
      }
      return true
    })
  } else if (before.length === 1 && before[0].phase === 'recap') {
    plan = before.filter((s) =>
      Object.values(contents).some((c) => c.exercises.some((e) => e.id === s.exerciseId)),
    )
  } else {
    plan = buildPlan(place.parts, place.minutes ?? 30, contents, studyAttempts(course), place.remaining)
    for (const part of place.parts) {
      const ids = new Set(raw[part]?.exercises.map((e) => e.objectiveId))
      for (const objectiveId of ids) {
        if (!course.scopes?.objectives[objectiveId] && !course.scopes?.reports.length) continue
        const hasCore = contents[part]?.exercises.some(
          (e) =>
            e.objectiveId === objectiveId &&
            requiredStudy(e) &&
            (!requiresApplication(course, objectiveId) || e.skill === 'apply'),
        )
        if (!hasCore) {
          const last = plan.findLastIndex((s) => s.part === part)
          plan.splice(last < 0 ? plan.length : last + 1, 0, {
            id: 'pending:' + objectiveId,
            part,
            objectiveId,
            phase: 'pending',
            required: true,
            seconds: 0,
          })
        }
      }
    }
  }
  const visible = visibleSteps(plan)
  const match = visible.findIndex((s) => s.id === (undo ? undo.id : current?.id))
  const alternative = visible.findIndex(
    (s) =>
      s.objectiveId === current?.objectiveId &&
      s.exerciseId &&
      !course.attempts.some((a) => a.sessionId === place.id && a.exerciseId === s.exerciseId),
  )
  const step = Math.max(
    0,
    match >= 0 ? match : alternative >= 0 ? alternative : Math.min(place.step, visible.length - 1),
  )
  const id = visible[step]?.exerciseId
  return {
    ...place,
    plan,
    step,
    inputs,
    draft: id ? inputs[id]?.draft : undefined,
    consulted: undefined,
    inlineId: plan.some((s) => s.exerciseId === place.inlineId) ? place.inlineId : undefined,
    stepStarted: match >= 0 ? place.stepStarted : place.seconds,
    previousPlan: undo ? undefined : { plan: before, id: current?.id },
    exercises: place.kind === 'review' ? plan.flatMap((s) => s.exerciseId ?? []) : place.exercises,
  }
}
export function requiredStudy(e: Exercise) {
  return (!e.purpose || e.purpose === 'core' || e.purpose === 'inline') && (e.required ?? !e.quick)
}

/** The optional break stops only the active clock. Its countdown is a
 * suggestion, never a gate on B, even on an earlier saved checkpoint. */
export function boundary(place: Place, now: number) {
  const steps = visibleSteps(place.plan ?? [])
  const rest = steps.findIndex((s) => s.phase === 'break')
  const inA = rest >= 0 && place.step <= rest
  const pause = inA && (rest === place.step || (place.breakAt !== undefined && now >= place.breakAt))
  const expired = place.deadline !== undefined && now >= place.deadline
  const breakUntil =
    inA && place.breakUntil !== undefined ? Math.min(place.breakUntil, now + 10 * 60000) : place.breakUntil
  return { rest, pause, expired, canResume: pause && !expired, breakUntil }
}
export function resumeBlock(place: Place, now = Date.now()): Place {
  const { exitedAt, deadline, startedAt, breakAt } = place
  if (!deadline || !startedAt || (!exitedAt && now < deadline)) return { ...place, paused: false }
  const elapsed = Math.max(0, Math.min(deadline, exitedAt ?? now) - startedAt)
  const { rest, breakUntil } = boundary(place, now)
  const inA = rest >= 0 && place.step < rest
  const inBreak = rest >= 0 && place.step === rest
  const duration = inA ? 90 : rest >= 0 ? 40 : (place.minutes ?? 50)
  const wait = inBreak ? Math.max(0, (breakUntil ?? 0) - now) : 0
  return {
    ...place,
    paused: false,
    startedAt: now,
    exitedAt: undefined,
    elapsedBefore: (place.elapsedBefore ?? 0) + elapsed,
    deadline: now + duration * 60000 + wait,
    breakAt: inA ? now + 40 * 60000 : breakAt,
    breakUntil: inA ? now + 50 * 60000 : breakUntil,
  }
}
