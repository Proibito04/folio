import { autoGrade, dueObjectives, type Contents } from './path'
import { quickView } from './choices'
import type { Exercise } from './path-schema'
import { statusFor } from './planner'
import { reviewEligible, compatibleAttempt, effectiveScope } from './scope'
import { itemIdentity, previouslyHelped } from './session'
import type { Attempt, Course, Objective, Place, PlanStep, Skill, Workspace } from './types'

export interface ReviewFilter {
  objectiveId?: string
  skill?: Skill
  /** Optional practice, including a date falling after the exam. */
  early?: boolean
}
type Status = ReturnType<typeof statusFor>
interface Topic {
  objective: Objective
  status: Status
}

function reason(status: Status, skill: Skill, today: string) {
  const gap = status.weakest
  if (gap?.skill === skill) {
    if (gap.gap) return 'Da riprendere · ' + gap.gap
    if (gap.assisted) return 'Prova a rispondere senza aiuti.'
    if (gap.result === 'partial') return 'Completa il ragionamento della volta scorsa.'
    return status.sure
      ? 'Eri molto sicuro della risposta sbagliata.'
      : 'La volta scorsa hai sbagliato questo punto.'
  }
  const task = skill === 'apply' ? 'applica il concetto' : 'spiega il concetto'
  return (
    (status.due < today
      ? 'Ripasso in ritardo'
      : status.due === today
        ? 'Ripasso previsto oggi'
        : 'Pratica anticipata') +
    ' · ' +
    task
  )
}

function estimate(e: Exercise) {
  return (
    e.seconds ??
    (e.type === 'choice' || (e.type === 'cloze' && e.gaps.length === 1) ? 60 : 'criteria' in e ? 360 : 120)
  )
}

function short(e: Exercise) {
  return estimate(e) <= 60 && (e.type === 'choice' || (e.type === 'cloze' && e.gaps.length === 1))
}

function sameItem(a: Attempt, e: Exercise) {
  if (a.exerciseId === e.id) return true
  const identity = itemIdentity(e)
  return (
    (a.fingerprint ? a.fingerprint === identity.fingerprint : a.question === e.question) ||
    !!(a.answerSet && a.answerSet === identity.answerSet)
  )
}

function rank(course: Course, all: Exercise[], topic: Topic, today: string, skill?: Skill, quick = false) {
  const { objective, status } = topic
  const target = skill ?? status.weakest?.skill ?? status.nextSkill
  const past = course.attempts.filter(
    (a) => a.objectiveId === objective.id && a.day <= today && compatibleAttempt(course, a),
  )
  if (!past.some((a) => a.result !== 'ungraded')) return []
  const concept = effectiveScope(course, objective.id).depth === 'concept'
  return all
    .flatMap((e) => {
      if (e.objectiveId !== objective.id || !reviewEligible(course, e)) return []
      if ((quick || skill) && e.skill !== target) return []
      if (quick && e.type === 'choice' && e.followUps && e.purpose !== 'reserve') return []
      if ((quick || concept) && !short(e)) return []
      // A due review must never expose an unattempted lesson requirement.
      const seen = past.findLastIndex((a) => sameItem(a, e))
      if (e.purpose !== 'reserve' && (e.required ?? !e.quick) && !past.some((a) => a.exerciseId === e.id))
        return []
      return [{ e, seen }]
    })
    .sort(
      (a, b) =>
        Number(b.e.skill === target) - Number(a.e.skill === target) ||
        Number(a.seen >= 0 || !!a.e.previewed) - Number(b.seen >= 0 || !!b.e.previewed) ||
        a.seen - b.seen ||
        Number(b.e.purpose === 'reserve') - Number(a.e.purpose === 'reserve') ||
        estimate(a.e) - estimate(b.e),
    )
    .map(({ e }) => e)
}

function step(topic: Topic, e: Exercise, today: string, quick = false): PlanStep {
  return {
    id: e.id,
    exerciseId: e.id,
    objectiveId: e.objectiveId,
    phase: quick ? 'quick' : 'review',
    required: true,
    seconds: estimate(e),
    reason: reason(topic.status, e.skill, today),
  }
}

export function planReview(
  course: Course,
  contents: Contents,
  today: string,
  minutes: number,
  filter: ReviewFilter = {},
): PlanStep[] {
  const all = Object.values(contents).flatMap((c) => c.exercises)
  const due =
    filter.early && filter.objectiveId
      ? course.objectives
          .filter((o) => o.guided && o.id === filter.objectiveId)
          .map((objective) => ({ objective, status: statusFor(course, objective.id, today) }))
      : dueObjectives(course, today)
  const queues = due
    .filter(({ objective }) => !filter.objectiveId || objective.id === filter.objectiveId)
    .map((topic) => ({ topic, items: rank(course, all, topic, today, filter.skill) }))
  let left = minutes * 60
  const plan: PlanStep[] = []
  const selected = new Set<string>()
  let extended = false
  let justification = false
  // Round-robin: an inexpensive second item must not displace a due topic.
  for (let turn = 0; turn < 2; turn++)
    for (const { topic, items } of queues) {
      if (turn && effectiveScope(course, topic.objective.id).depth === 'concept') continue
      const next = items.find((e) => {
        if (estimate(e) > left || (e.type === 'choiceJustify' ? justification : 'criteria' in e && extended))
          return false
        const { fingerprint, answerSet } = itemIdentity(e)
        return (
          !selected.has(e.id) &&
          !selected.has('stem:' + fingerprint) &&
          !(answerSet && selected.has('answers:' + answerSet))
        )
      })
      if (!next) continue
      if (next.type === 'choiceJustify') justification = true
      else if ('criteria' in next) extended = true
      const { fingerprint, answerSet } = itemIdentity(next)
      selected.add(next.id)
      selected.add('stem:' + fingerprint)
      if (answerSet) selected.add('answers:' + answerSet)
      const selection = step(topic, next, today)
      plan.push(selection)
      left -= selection.seconds
    }
  // Urgency and round-robin decide which items fit. Present that frozen
  // selection from easier to harder, preserving priority within each level.
  const levels = new Map(all.map((e) => [e.id, e.difficulty]))
  return plan.sort((a, b) => (levels.get(a.id) ?? 1) - (levels.get(b.id) ?? 1))
}

function review(plan: PlanStep[], minutes: number): Place {
  return {
    id: crypto.randomUUID(),
    kind: 'review',
    parts: [],
    step: 0,
    seconds: 0,
    minutes,
    startedAt: Date.now(),
    plan,
    exercises: plan.map((s) => s.exerciseId!),
    timing: {},
  }
}

export function reviewPlace(
  course: Course,
  contents: Contents,
  today: string,
  minutes: number,
  filter?: ReviewFilter,
) {
  const plan = planReview(course, contents, today, minutes, filter)
  return plan.length ? { ...review(plan, minutes), optionsPilot: true } : undefined
}

export function quickUsed(course: Course, today: string, id: string) {
  return course.attempts.some(
    (a) => a.objectiveId === id && a.day === today && a.origin === 'quick' && a.result !== 'ungraded',
  )
}

function quickCandidate(course: Course, contents: Contents, today: string, id: string, selectedId?: string) {
  if (quickUsed(course, today, id)) return
  const objective = course.objectives.find((o) => o.id === id && o.guided)
  const status = statusFor(course, id, today)
  if (!objective || !status.attempted || !status.due || status.due > today) return
  const topic = { objective, status }
  const eligible = rank(
    course,
    Object.values(contents).flatMap((c) => c.exercises),
    topic,
    today,
    undefined,
    true,
  )
  // A variant generated in another tab must not invalidate an eligible
  // question already being answered. Recheck the same id against today's rules.
  const e = selectedId ? eligible.find((e) => e.id === selectedId) : eligible[0]
  const latest = course.attempts.findLast((a) => a.objectiveId === id && a.day <= today)
  if (e && latest) return { topic, e: quickView(e), latest }
}

export function canVerify(course: Course, contents: Contents, today: string, id: string) {
  return !!quickCandidate(course, contents, today, id)
}

export function quickPlace(course: Course, contents: Contents, today: string, id: string): Place | undefined {
  const candidate = quickCandidate(course, contents, today, id)
  if (!candidate) return
  const { topic, e, latest } = candidate
  return {
    ...review([step(topic, e, today, true)], 1),
    quick: true,
    verification: { day: today, objectiveId: id, latestId: latest.id, due: topic.status.due },
  }
}

/** A save may include a finishing navigation. Authorise against the previous
 * checkpoint, the server's own day, latest evidence and the stored answer key.
 * This runs synchronously between revision check and write. */
export function validQuickSave(
  before: Workspace,
  after: Workspace,
  today: string,
  contentsFor: (book: string) => Contents,
) {
  for (const book of after.books) {
    if (!Array.isArray(book.course?.attempts)) return false
    const previous = before.books.find((b) => b.id === book.id)
    const old = new Map(previous?.course.attempts.map((a) => [a.id, a]))
    const awarded = new Set<string>()
    const quickIds = new Set<string>()
    for (const a of book.course.attempts) {
      if (!a) return false
      if (a.origin === 'quick') {
        if (!a.id || quickIds.has(a.id)) return false
        quickIds.add(a.id)
      }
      const prior = old.get(a.id)
      if (prior) {
        if (a.origin === 'quick' || prior.origin === 'quick') {
          if (
            a.origin !== prior.origin ||
            a.sessionId !== prior.sessionId ||
            JSON.stringify(a.response) !== JSON.stringify(prior.response) ||
            a.result !== prior.result ||
            a.day !== prior.day ||
            a.assisted !== prior.assisted ||
            a.objectiveId !== prior.objectiveId ||
            a.exerciseId !== prior.exerciseId ||
            a.skill !== prior.skill ||
            a.firstSubmission !== prior.firstSubmission ||
            a.dueBefore !== prior.dueBefore ||
            a.retryOf !== prior.retryOf ||
            a.previousAssistance !== prior.previousAssistance
          )
            return false
        }
        continue
      }
      const place = previous?.place ?? book.place
      if (a.origin !== 'quick') {
        if (place?.quick && a.sessionId === place.id) return false
        continue
      }
      const guard = place?.verification
      const run =
        !place &&
        book.runs?.find(
          (r) =>
            r.id === a.sessionId &&
            r.day === today &&
            r.steps.length === 1 &&
            r.steps[0].phase === 'quick' &&
            r.steps[0].exerciseId === a.exerciseId,
        )
      if (
        !previous ||
        (!run &&
          (!place?.quick ||
            !guard ||
            place.id !== a.sessionId ||
            !guard.day ||
            guard.day > today ||
            guard.objectiveId !== a.objectiveId)) ||
        a.day !== today ||
        awarded.has(a.objectiveId) ||
        !a.firstSubmission ||
        a.retryOf
      )
        return false
      // An open check can cross midnight. Revalidate the same question and
      // the daily allowance on the submission day, keeping the original evidence.
      const candidate = quickCandidate(
        previous.course,
        contentsFor(book.id),
        today,
        a.objectiveId,
        previous.place?.exercises[0],
      )
      if (
        !candidate ||
        (guard && (candidate.latest.id !== guard.latestId || guard.due !== candidate.topic.status.due)) ||
        a.dueBefore !== candidate.topic.status.due ||
        candidate.e.id !== a.exerciseId ||
        (place && place.exercises[0] !== a.exerciseId) ||
        candidate.e.skill !== a.skill ||
        !a.response
      )
        return false
      const input = place?.inputs?.[candidate.e.id]
      if (
        (input?.hint ||
          input?.consulted ||
          place?.consulted ||
          a.previousAssistance ||
          previouslyHelped(previous, today, candidate.e.id, guard?.day)) &&
        !a.assisted
      )
        return false
      if (candidate.e.type === 'choice') {
        const selected = a.response.selected
        const options = candidate.e.options
        if (
          !Array.isArray(selected) ||
          !selected.length ||
          new Set(selected).size !== selected.length ||
          selected.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length)
        )
          return false
      } else if (typeof a.response.texts?.[0] !== 'string' || !a.response.texts[0].trim()) return false
      if (autoGrade(candidate.e, a.response).result !== a.result) return false
      awarded.add(a.objectiveId)
    }
    // A normal full save cannot erase the daily guard. Explicit course
    // restart and deletion use the separate course transaction.
    for (const prior of old.values()) if (prior.origin === 'quick' && !quickIds.has(prior.id)) return false
  }
  return true
}
