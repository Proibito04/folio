import { shift } from './dates'
import { compatibleAttempt, requiresApplication } from './scope'
import type { Activity, Attempt, Course, Objective, Skill } from './types'

export interface Plan {
  activities: Activity[]
  atRisk: string[]
  shortage: number
  days: number
  /** Target for new work today, before rounding up to whole activities. */
  newMinutes: number
  /** Time needed for all remaining first attempts, including today's plan. */
  remainingMinutes: number
}

export function inScope(objective: Objective) {
  // Approved guided objectives define their own scope, even when only notes are cited.
  return !!objective.guided || !objective.outOfScope || !!objective.include
}

function history(course: Course, today: string) {
  return course.attempts
    .filter((a) => a.day <= today && compatibleAttempt(course, a))
    .sort((a, b) => a.day.localeCompare(b.day))
}

// Several exercises can cover one objective on the same day. Each keeps its
// final result, and the weakest one counts, so a later success on a different
// exercise does not hide a gap.
function settle(attempts: Attempt[]) {
  if (!attempts.every((a) => a.exerciseId)) return attempts
  const finals = new Map<string, Attempt>()
  for (const a of attempts) if (a.result !== 'ungraded') finals.set(a.day + a.exerciseId, a)
  const weakness = (a: Attempt) =>
    a.result === 'incorrect' ? (a.confidence === 3 ? 4 : 3) : a.result === 'partial' ? 2 : a.assisted ? 1 : 0
  return [...finals.values()].sort((a, b) => a.day.localeCompare(b.day) || weakness(a) - weakness(b))
}

// A day is counted once even if a student submits several variations. Hints
// and mistakes break the unaided streak. Ungraded work has no effect on it.
function assess(attempts: Attempt[], bothSkills = false) {
  const clean = (a?: Attempt) =>
    a?.result === 'correct' &&
    !a.assisted &&
    !a.previousAssistance &&
    (a.origin !== 'quick' || (a.firstSubmission === true && !a.retryOf))
  const skill: Partial<Record<Skill, Attempt>> = {}
  const goodDays = new Set<string>()
  let last: Attempt | undefined
  for (const a of settle(attempts)) {
    if (a.result === 'ungraded') continue
    last = skill[a.skill] = a
    if (clean(a)) goodDays.add(a.day)
    else goodDays.clear()
  }
  const explain = clean(skill.explain)
  const apply = clean(skill.apply)
  const weakest = (result: Attempt['result']) => Object.values(skill).find((a) => a.result === result)
  const mistake = Object.values(skill).some((a) => a.result === 'incorrect')
  const partial = Object.values(skill).some((a) => a.result === 'partial')
  // Being sure of a wrong answer is the hardest kind of mistake to notice alone.
  const sure = Object.values(skill).some((a) => a.result === 'incorrect' && a.confidence === 3)
  const assisted = Object.values(skill).some(
    (a) => a.assisted || a.previousAssistance || (a.result === 'correct' && !clean(a)),
  )
  const gap =
    Object.values(skill).find((a) => a.result === 'incorrect' && a.confidence === 3) ??
    weakest('incorrect') ??
    weakest('partial') ??
    Object.values(skill).find((a) => !clean(a))
  const confirmed =
    goodDays.size >= 2 && !mistake && !partial && !assisted && (!bothSkills || (explain && apply))
  const interval = confirmed ? [3, 7, 14][Math.min(2, goodDays.size - 2)] : 1
  const baseDay = last?.day ?? attempts.at(-1)?.day

  // Only an assessed ordinary attempt or a clean verification of all
  // remaining gaps may move the date. Skips never enter attempt history.
  const final = attempts.findLast((a) => a.result !== 'ungraded')
  const pinned = final?.origin === 'quick' && (!clean(final) || gap || (bothSkills && !(explain && apply)))
  let nextSkill: Skill = 'explain'
  if (bothSkills) {
    if (last && !clean(last)) nextSkill = last.skill
    else if (explain && (!apply || last?.skill === 'explain')) nextSkill = 'apply'
  }
  if (gap) nextSkill = gap.skill
  return {
    attempted: attempts.length > 0,
    revisited: attempts.length > 1 && attempts[0].day !== attempts.at(-1)?.day,
    confirmed,
    mistake,
    partial,
    sure,
    /** The answer that still needs work. */
    weakest: gap,
    explain,
    apply,
    assisted,
    nextSkill,
    due: pinned && final.dueBefore ? final.dueBefore : baseDay ? shift(baseDay, interval) : '',
  }
}

/** Lower comes first. */
export function reviewPriority(status: ReturnType<typeof assess>) {
  if (status.mistake) return status.sure ? -1 : 0
  if (status.partial || status.assisted) return 1
  return status.confirmed ? 3 : 2
}

export function statusFor(course: Course, id: string, today: string) {
  const attempts = course.attempts.filter(
    (a) => a.objectiveId === id && a.day <= today && compatibleAttempt(course, a),
  )
  attempts.sort((a, b) => a.day.localeCompare(b.day))
  return assess(attempts, requiresApplication(course, id))
}

// Import already rejects duplicates. Also deduplicate here so a restored
// notebook cannot count two files for the same exam or expose a set-aside copy.
export function examPapers(course: Course) {
  const seen = new Set<string>()
  return course.sources
    .filter((s) => s.kind === 'exam')
    .sort((a, b) => Number(!!b.heldOut) - Number(!!a.heldOut))
    .filter((s) => {
      const keys = ['exam:' + (s.examId || s.id).trim().toLowerCase().replace(/\s+/g, ' ')]
      if (s.fingerprint) keys.push('file:' + s.fingerprint)
      const duplicate = keys.some((k) => seen.has(k))
      keys.forEach((k) => seen.add(k))
      return !duplicate && !s.heldOut
    })
}

const appliedTask = (task: string) => /^(apply|design|calculate)$/i.test(task)

export function examStats(course: Course, id: string) {
  const exams = examPapers(course)
  const sourceIds: string[] = []
  const shares: number[] = []
  let applicationShare = 0
  for (const exam of exams) {
    const matches = exam.questions.filter((q) => q.objectiveIds.includes(id))
    if (!matches.length) continue
    sourceIds.push(exam.id)
    // Only compare fractions of fully scored papers. An unknown mark is
    // different from a zero, and points on different scales cannot be summed.
    if (exam.questions.every((q) => q.points != null && q.points >= 0)) {
      const total = exam.questions.reduce((sum, q) => sum + q.points!, 0)
      if (total) {
        shares.push(matches.reduce((sum, q) => sum + q.points!, 0) / total)
        applicationShare += matches.reduce((sum, q) => sum + (appliedTask(q.task) ? q.points! : 0), 0) / total
      }
    }
  }
  const count = sourceIds.length
  const total = exams.length
  const label = !count ? '' : total === 1 ? 'Appeared on this exam' : count + ' of ' + total + ' exams'
  const sum = shares.reduce((a, b) => a + b, 0)
  const share = shares.length === count && count ? sum / count : undefined
  const preferredSkill: Skill | undefined =
    share && Math.abs(2 * applicationShare - sum) > 1e-8
      ? applicationShare > sum / 2
        ? 'apply'
        : 'explain'
      : undefined
  return { count, total, sourceIds, label, share, preferredSkill }
}

// Learn the student's pace from first attempts, excluding quick skips and
// retries. Two initial observations at the default pace smooth early outliers.
function pace(course: Course, attempts: Attempt[]) {
  const expected = new Map(course.objectives.map((o) => [o.id, o.minutes]))
  let total = 2
  let count = 2
  for (const a of attempts) {
    const minutes = expected.get(a.objectiveId)
    if (!minutes) continue
    expected.delete(a.objectiveId)
    if (a.seconds < 30 || a.result === 'ungraded') continue
    total += Math.max(0.5, Math.min(2, a.seconds / (60 * minutes)))
    count++
  }
  return total / count
}

function estimate(o: Objective, factor: number) {
  return Math.max(1, Math.round(o.minutes * (o.manualMinutes ? 1 : factor)))
}

export function estimatedMinutes(course: Course, objective: Objective) {
  return estimate(objective, pace(course, course.attempts))
}

// A depth-first walk preserves course order except where a prerequisite
// needs to move forward. Mark a pending visit as blocked to stop cycles.
function orderByPrerequisites(objectives: Objective[], attempted: Set<string>) {
  const byId = new Map(objectives.map((o) => [o.id, o]))
  const available = new Map<string, boolean>()
  const ordered: Objective[] = []
  function visit(o: Objective): boolean {
    if (available.has(o.id)) return available.get(o.id)!
    available.set(o.id, false)
    const ready =
      !o.missing &&
      o.prerequisites.every((id) => {
        const requirement = byId.get(id)
        return !requirement || attempted.has(id) || visit(requirement)
      })
    available.set(o.id, ready)
    ordered.push(o)
    return ready
  }
  objectives.forEach(visit)
  return { ordered, available }
}

export function planSession(course: Course, today: string, minutes: number, shorter = false): Plan {
  const budget = Math.max(0, Math.floor(minutes))
  const days = Math.max(0, (Date.parse(course.examDate) - Date.parse(today)) / 86400000) || 0
  const laterMinutes = Math.max(0, days - 1) * course.minutes
  const historyToDate = history(course, today)
  const byObjective = new Map<string, Attempt[]>()
  for (const a of historyToDate) {
    if (!byObjective.has(a.objectiveId)) byObjective.set(a.objectiveId, [])
    byObjective.get(a.objectiveId)!.push(a)
  }
  const factor = pace(course, historyToDate)
  const { ordered, available } = orderByPrerequisites(
    course.objectives.filter(inScope),
    new Set(byObjective.keys()),
  )
  const applied = new Set<string>()
  for (const s of course.sources) {
    if (s.heldOut || !['practice', 'recalled', 'exam'].includes(s.kind)) continue
    for (const q of s.questions) {
      if (appliedTask(q.task)) q.objectiveIds.forEach((id) => applied.add(id))
    }
  }

  const atRisk: string[] = []
  let remainingMinutes = 0
  const fresh: Activity[] = []
  const reviews: {
    activity: Activity
    priority: number
    due: string
    stats: ReturnType<typeof examStats>
  }[] = []
  const practice: Activity[] = []
  for (const o of ordered) {
    const objectiveId = o.id
    const bothSkills = requiresApplication(course, objectiveId)
    const status = assess(byObjective.get(objectiveId) || [], bothSkills)
    const duration = Math.ceil(estimate(o, factor) / (shorter ? 2 : 1))
    if (!status.attempted) {
      remainingMinutes += duration
      if (!available.get(objectiveId) || (course.examDate && remainingMinutes > budget + laterMinutes)) {
        atRisk.push(objectiveId)
      }
      if (!available.get(objectiveId)) continue
      const apply = bothSkills && applied.has(objectiveId)
      fresh.push({
        objectiveId,
        minutes: duration,
        kind: apply ? 'practice' : 'new',
        skill: apply ? 'apply' : 'explain',
        reason: apply
          ? 'Try a guided exercise from your material'
          : o.prerequisites.length
            ? 'Build on the earlier concepts'
            : 'Learn with a worked example',
      })
      continue
    }

    if (!available.get(objectiveId)) continue
    const due = status.due
    const minutes = Math.min(5, duration)
    if (status.mistake || status.partial || status.assisted || due <= today) {
      const priority = reviewPriority(status)
      const reason = status.mistake
        ? 'Revisit a mistake from your last attempt'
        : status.partial
          ? 'Complete a partially correct answer'
          : status.assisted
            ? 'Try again without a hint'
            : due < today
              ? 'Catch up on an overdue review'
              : 'Due for spaced review today'
      const stats = examStats(course, objectiveId)
      // Prior achievement takes precedence. Only choose a higher-value
      // format once the student has demonstrated both skills independently.
      const skill =
        bothSkills && status.explain && status.apply && stats.preferredSkill
          ? stats.preferredSkill
          : status.nextSkill
      reviews.push({
        activity: { objectiveId, minutes, kind: 'review', skill, reason },
        priority,
        due,
        stats,
      })
    } else if (bothSkills && (!status.explain || !status.apply)) {
      practice.push({
        objectiveId,
        minutes,
        kind: 'practice',
        skill: status.nextSkill,
        reason: status.nextSkill === 'apply' ? 'Apply what you learned' : 'Explain it in your own words',
      })
    }
  }

  reviews.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.due.localeCompare(b.due) ||
      b.stats.count - a.stats.count ||
      (a.stats.share != null && b.stats.share != null ? b.stats.share - a.stats.share : 0),
  )

  const shortage = course.examDate ? Math.max(0, remainingMinutes - budget - laterMinutes) : 0
  // The average spreads first attempts over the remaining days. If a
  // longer session today is needed to stay on schedule, reserve that too.
  const target = course.examDate
    ? Math.max(Math.ceil(remainingMinutes / Math.max(1, days)), remainingMinutes - laterMinutes)
    : Math.ceil(budget / 2)
  // On a very short day, rounding the reserve up to a whole lesson every
  // time can starve reviews. Alternate when the last session included a
  // first attempt, provided the remaining work still fits on later days.
  const last = historyToDate.at(-1)
  const lastIncludedNew =
    last &&
    Array.from(byObjective.values()).some(([a]) => a.sessionId === last.sessionId && a.day === last.day)
  const reviewOnly =
    fresh.length &&
    reviews.length &&
    target < fresh[0].minutes &&
    budget <= fresh[0].minutes &&
    budget <= reviews[0].activity.minutes &&
    lastIncludedNew &&
    (!course.examDate || remainingMinutes <= laterMinutes)
  const newMinutes = reviewOnly ? 0 : Math.min(remainingMinutes, budget, target)
  const first: Activity[] = []
  const due: Activity[] = []
  let left = budget
  function take(activity: Activity, into: Activity[]) {
    const size = Math.min(left, activity.minutes)
    into.push({ ...activity, minutes: size, shorter: shorter || size < activity.minutes })
    left -= size
  }
  let index = 0
  while (left && index < fresh.length && budget - left < newMinutes) take(fresh[index++], first)
  for (const { activity } of reviews) {
    if (!left) break
    take(activity, due)
  }
  while (left && index < fresh.length) take(fresh[index++], first)
  for (const activity of practice) {
    if (!left) break
    take(activity, first)
  }
  return { activities: [...due, ...first], atRisk, shortage, days, newMinutes, remainingMinutes }
}
