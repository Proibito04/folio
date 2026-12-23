import { shift } from './dates'
import { partProgress, type Contents, type StudyPath } from './path'
import { pendingRecaps } from './session'
import { inScope, reviewPriority, statusFor } from './planner'
import { compatibleAttempt, requiresApplication, scopedContents } from './scope'
import type { Attempt, Course, Notebook, Run, Skill } from './types'

const personal = (id: string) => !id.startsWith('demo-')
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map((r) => [r.id, r])).values()]
const byDay = (a: { day: string }, b: { day: string }) => a.day.localeCompare(b.day)
const skills: Skill[] = ['explain', 'apply']
const key = (a: Attempt) => a.objectiveId + ':' + a.skill
const score = () => ({ correct: 0, total: 0 })
export type Score = ReturnType<typeof score>

function add(result: Score, attempt: Attempt) {
  result.total++
  if (attempt.result === 'correct') result.correct++
}

/** Preserve ordering within each local day, including retries. A legacy completion
 * can identify a review, but cannot establish a first submission or a fresh item. */
function personalCourse(book: Notebook, today: string): Course {
  const { course } = book
  const objectives = unique(course.objectives.filter(inScope))
  const ids = new Set(objectives.map((o) => o.id))
  const kinds = new Map([...(book.completions ?? []), ...(book.runs ?? [])].map((r) => [r.id, r.kind]))
  const attempts = unique(course.attempts)
    .filter(
      (a) =>
        personal(a.id) &&
        personal(a.sessionId) &&
        a.day <= today &&
        ids.has(a.objectiveId) &&
        compatibleAttempt(course, a),
    )
    .map((a) => (!a.origin && kinds.get(a.sessionId) === 'review' ? { ...a, origin: 'review' as const } : a))
  return { ...course, objectives, attempts: attempts.sort(byDay) }
}

interface Outcome {
  objectiveId: string
  skill: Skill
  delayed: Score
  passes: number
  checked: number
  errors: number
}

function sessionPilot(run: Run) {
  const missed = new Set(run.missed)
  const missing = run.steps.filter((s) => s.required && missed.has(s.id))
  return {
    run,
    estimate: run.steps.reduce((sum, step) => sum + step.seconds, 0) || run.planned,
    core: missing.filter((s) => s.phase === 'practice' || s.phase === 'inline' || s.phase === 'pending')
      .length,
    recaps: missing.filter((s) => s.phase === 'recap').length,
    objectives: [...new Set(run.steps.flatMap((s) => (s.objectiveId ? [s.objectiveId] : [])))],
    outcomes: new Map<string, Outcome>(),
  }
}
type Pilot = ReturnType<typeof sessionPilot>

/** Attribute follow-ups to the last lesson that practised this objective and skill.
 * No date filter here. A review after session ten can still inform the pilot. */
function followUp(pilot: Pilot[]) {
  const sessions = new Map(pilot.map((item) => [item.run.id, item]))
  const latest = new Map<string, Outcome>()
  const pending = new Map<string, { day: string; item: Outcome }>()
  return (a: Attempt, delayed: boolean, clean: boolean) => {
    const id = key(a)
    const previous = latest.get(id)
    const pass = pending.get(id)
    if (pass && a.day > pass.day) {
      pass.item.checked++
      if (a.result !== 'correct') pass.item.errors++
      pending.delete(id)
    }
    if (previous && delayed) add(previous.delayed, a)
    if (a.origin === 'quick' && previous && clean && a.result === 'correct' && !pending.has(id)) {
      previous.passes++
      pending.set(id, { day: a.day, item: previous })
    }
    if (a.origin === 'practice' || a.origin === 'inline' || a.origin === 'recap') {
      const current = sessions.get(a.sessionId)
      if (!current) {
        latest.delete(id)
        return
      }
      const outcome = current.outcomes.get(id) ?? {
        objectiveId: a.objectiveId,
        skill: a.skill,
        delayed: score(),
        passes: 0,
        checked: 0,
        errors: 0,
      }
      current.outcomes.set(id, outcome)
      latest.set(id, outcome)
    }
  }
}

function evidence(course: Course, since: string, pilot: Pilot[]) {
  const delayed = {
    ...score(),
    explain: score(),
    apply: score(),
    missed: [] as Attempt[],
    options: { immediate: score(), 'recall-first': score() },
    assisted: 0,
    repeated: 0,
  }
  const track = followUp(pilot)
  const last = new Map<string, Attempt>()
  const seen = new Set<string>()
  for (const a of course.attempts) {
    const id = key(a)
    // Standalone lessons have a single written prompt. Guided exercises also
    // need the captured identity (cloze text, choices independent of order).
    const prompt = a.question
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
    const stem = a.fingerprint || prompt
    const identities = [
      a.exerciseId && 'exercise:' + a.exerciseId,
      stem && 'stem:' + a.objectiveId + ':' + stem,
      a.answerSet && 'answers:' + a.objectiveId + ':' + a.answerSet,
    ].filter((s): s is string => !!s)
    const repeated =
      !!a.previewed || !!a.retryOf || a.firstSubmission === false || identities.some((s) => seen.has(s))
    identities.forEach((s) => seen.add(s))
    if (a.result === 'ungraded') continue

    // Even assisted practice and retries restart the spacing interval. Never
    // look through a more recent, poorly documented submission to an older one.
    const prior = last.get(id)
    last.set(id, a)
    const helped = a.assisted || a.previousAssistance
    const clean = a.firstSubmission === true && !a.retryOf && !a.assisted && a.previousAssistance === false
    const known =
      a.origin &&
      (a.exerciseId ? a.fingerprint && (!a.response?.selected || a.answerSet) : !course.guided && prompt)
    const eligible = !!(known && clean && !repeated && prior?.origin && prior.day <= shift(a.day, -3))
    track(a, eligible, clean)
    if (a.day < since) continue
    // A retry can carry previousAssistance. Report it once, as a repeat.
    if (repeated) delayed.repeated++
    else if (helped) delayed.assisted++
    if (!eligible) continue
    add(delayed, a)
    add(delayed[a.skill], a)
    if (a.origin === 'review' && (a.choiceDisplay === 'immediate' || a.choiceDisplay === 'recall-first'))
      add(delayed.options[a.choiceDisplay], a)
    if (a.result !== 'correct') delayed.missed.push(a)
  }
  return delayed
}

function timeReport(book: Notebook, runs: Run[], since: string, today: string) {
  const modes = [50, 90].map((minutes) => ({ minutes, count: 0, active: 0, elapsed: 0, breaks: 0 }))
  const time = { reading: 0, practice: 0, review: 0, breaks: 0, elapsed: 0, runs: 0, unknown: 0, modes }
  const recorded = new Set(runs.map((r) => r.id))
  for (const run of runs) {
    if (run.day < since) continue
    // Interrupting a pre-plan lesson can save its active clock as a Run.
    // In that case elapsed simply echoes seconds and has no separate meaning.
    if (!run.planned && !run.steps.length) {
      if (run.kind === 'review') time.review += run.seconds
      else time.unknown += run.seconds
      continue
    }
    time.runs++
    time.elapsed += run.elapsed
    if (run.kind === 'review') {
      time.review += run.seconds
      continue
    }
    let assigned = 0
    let breaks = 0
    for (const step of unique(run.steps)) {
      const seconds = run.timing[step.id] ?? 0
      if (step.phase === 'break') breaks += step.seconds
      else if (step.phase === 'read') time.reading += seconds
      else if (step.phase === 'review' || step.phase === 'quick') time.review += seconds
      else if (step.phase === 'pending') continue
      else time.practice += seconds
      assigned += seconds
    }
    time.unknown += Math.max(0, run.seconds - assigned)
    time.breaks += breaks
    const mode = modes.find((m) => m.minutes * 60 === run.planned)
    if (mode && !run.purpose) {
      mode.count++
      mode.active += run.seconds
      mode.elapsed += run.elapsed
      mode.breaks += breaks
    }
  }
  // Old completions have an active clock only. Attempt.seconds can overlap it.
  for (const c of unique(book.completions ?? [])) {
    if (!personal(c.id) || recorded.has(c.id) || c.day < since || c.day > today) continue
    if (c.kind === 'review' || c.reviewOnly) time.review += c.seconds
    else time.unknown += c.seconds
  }
  return time
}

function progress(course: Course, today: string) {
  const states = course.objectives
    .map((objective) => ({
      objective,
      status: statusFor(course, objective.id, today),
    }))
    .filter((row) => row.status.attempted)
  const targets = states
    .sort(
      (a, b) =>
        reviewPriority(a.status) - reviewPriority(b.status) || a.status.due.localeCompare(b.status.due),
    )
    .flatMap(({ objective, status }) => {
      const gaps = skills.filter(
        (skill) =>
          !status[skill] &&
          (skill === 'explain' ||
            requiresApplication(course, objective.id) ||
            status.weakest?.skill === skill),
      )
      const needed = gaps.length ? gaps : status.due <= today ? [status.nextSkill] : []
      if (needed.length > 1 && needed[1] === status.nextSkill) needed.reverse()
      return needed.map((skill) => ({
        objectiveId: objective.id,
        title: objective.title,
        skill,
        due: status.due,
        early: status.due > today,
        gap: gaps.includes(skill),
        issue: status.weakest?.skill === skill ? status.weakest : undefined,
      }))
    })
  return {
    total: course.objectives.length,
    covered: states.length,
    confirmed: states.filter(({ status }) => status.confirmed).length,
    due: states.filter(({ status }) => status.due === today).length,
    overdue: states.filter(({ status }) => status.due < today).length,
    sure: states.filter(({ status }) => status.sure).length,
    targets,
  }
}

export function courseStatistics(book: Notebook, today: string, since = '') {
  const course = personalCourse(book, today)
  const runs = unique(book.runs ?? [])
    .filter((r) => personal(r.id) && r.day <= today)
    .sort(byDay)
  const pilot = runs
    // Reopening a missed recap creates a short study run of its own.
    .filter(
      (r) => r.kind === 'study' && !r.purpose && r.planned > 0 && r.steps.some((s) => s.phase !== 'recap'),
    )
    .slice(0, 10)
    .map(sessionPilot)
  const delayed = evidence(course, since, pilot)
  return { delayed, pilot, progress: progress(course, today), time: timeReport(book, runs, since, today) }
}

export function requiredProgress(book: Notebook, today: string, path: StudyPath, raw: Contents) {
  const course = personalCourse(book, today)
  const contents = scopedContents(course, raw)
  let done = 0
  let total = 0
  for (const part of path.modules.flatMap((m) => m.parts)) {
    const work = partProgress(part.id, contents, course)
    done += work.done
    total += work.total
  }
  // Joint recaps have no per-skill credit, but still count as submitted.
  return { done, total, recaps: pendingRecaps(book, contents).length }
}
