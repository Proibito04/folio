import { scopedContents, requiresApplication } from './scope'
import type { Contents } from './path'
import type { Exercise } from './path-schema'
import type { Attempt, Course, Place, PlanStep, Run } from './types'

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
    phase: review ? 'review' : e.quick ? 'inline' : 'practice',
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
  const reading = ready.map((part): PlanStep => ({
    id: 'read:' + part,
    part,
    phase: 'read',
    required: true,
    seconds: Math.round((minutes * 30) / ready.length),
  }))
  const work = ready.flatMap((part) =>
    contents[part].exercises
      .filter((e) => !remaining || (requiredStudy(e) && !answered.has(e.id)))
      .map((e) => questionStep(e, part)),
  )
  return remaining
    ? work.map((s) => (s.phase === 'inline' ? { ...s, phase: 'practice' as const } : s))
    : [...reading, ...work]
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
  return { ...place, plan, remaining, minutes, startedAt: now, timing: {} }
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
    planned: (place.minutes ?? 0) * 60,
    seconds,
    elapsed:
      place.startedAt === undefined ? seconds : Math.max(0, Math.floor((now - place.startedAt) / 1000)),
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
