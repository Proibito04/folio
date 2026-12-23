import { scopedContents, requiresApplication } from './scope'
import type { Contents } from './path'
import type { Exercise } from './path-schema'
import type { Attempt, Course, Notebook, Place, PlanStep, Run } from './types'

export const visibleSteps = (plan: PlanStep[]) => plan.filter((s) => s.phase !== 'inline')
export function studySubmission(a: Attempt) {
  return !a.origin || a.origin === 'practice' || a.origin === 'inline'
}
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
  let written = !!recap
  for (const [index, part] of ready.entries()) {
    const exercises = contents[part].exercises
    const core = exercises.filter((e) => !e.purpose || e.purpose === 'core' || e.purpose === 'inline')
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
      if ('criteria' in e && e.type !== 'choiceJustify') {
        if (written) continue
        written = true
        step.seconds = full ? 180 : 360
      } else {
        if (step.seconds > budget) continue
        budget -= step.seconds
      }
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
  const submitted = new Set(book.course.attempts.filter((a) => a.origin === 'recap').map((a) => a.exerciseId))
  const pending = new Map<string, PlanStep>()
  for (const run of book.runs ?? [])
    for (const step of run.steps)
      if (
        step.phase === 'recap' &&
        run.missed.includes(step.id) &&
        available.has(step.id) &&
        !submitted.has(step.id)
      )
        pending.set(step.id, step)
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
      ? buildPlan(place.parts, minutes, contents, course.attempts, remaining)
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
  const submitted = new Set(attempts.filter((a) => a.sessionId === place.id).map((a) => a.exerciseId))
  return {
    id: place.id,
    kind: place.kind,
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
export function itemIdentity(e: Exercise) {
  const normal = (t: string) =>
    t
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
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

/** Re-evaluate only on a scope edit, explicit undo or arrival of a requested
 * replacement. Anchor the cursor and typed work to ids, even while retired. */
export function reconcilePlan(course: Course, place: Place, raw: Contents): Place {
  const contents = scopedContents(course, raw)
  const before = place.plan ?? startPlace(place, raw, course, place.parts.length * 30).plan!
  const current = visibleSteps(before)[place.step]
  const inputs = { ...place.inputs }
  if (current?.exerciseId && place.draft !== undefined)
    inputs[current.exerciseId] = { ...inputs[current.exerciseId], draft: place.draft }
  const undo = !course.scopes?.undo && place.previousPlan
  let plan: PlanStep[]
  if (undo) plan = undo.plan
  else if (place.kind === 'review') {
    const allowed = new Set(Object.values(contents).flatMap((c) => c.exercises.map((e) => e.id)))
    plan = before.filter((s) => s.exerciseId && allowed.has(s.exerciseId))
  } else {
    plan = buildPlan(place.parts, place.minutes ?? 30, contents, course.attempts, place.remaining)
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
    inlineId: plan.some((s) => s.exerciseId === place.inlineId) ? place.inlineId : undefined,
    stepStarted: match >= 0 ? place.stepStarted : place.seconds,
    previousPlan: undo ? undefined : { plan: before, id: current?.id },
    exercises: place.kind === 'review' ? plan.flatMap((s) => s.exerciseId ?? []) : place.exercises,
  }
}
export function requiredStudy(e: Exercise) {
  return (!e.purpose || e.purpose === 'core' || e.purpose === 'inline') && (e.required ?? !e.quick)
}

/** The wall clock includes feedback, suspension and the scheduled break.
 * The active clock is stopped during the break and once the block expires. */
export function boundary(place: Place, now: number) {
  const steps = visibleSteps(place.plan ?? [])
  const rest = steps.findIndex((s) => s.phase === 'break')
  const inA = rest >= 0 && place.step <= rest
  const pause = inA && (rest === place.step || (place.breakAt !== undefined && now >= place.breakAt))
  const expired = place.deadline !== undefined && now >= place.deadline
  return { rest, pause, expired, canResume: pause && now >= (place.breakUntil ?? 0) }
}
export function resumeBlock(place: Place, now = Date.now()): Place {
  const { exitedAt, deadline, startedAt, breakAt, breakUntil } = place
  if (!deadline || !startedAt || (!exitedAt && now < deadline)) return { ...place, paused: false }
  const elapsed = Math.max(0, Math.min(deadline, exitedAt ?? now) - startedAt)
  const { rest } = boundary(place, now)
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
