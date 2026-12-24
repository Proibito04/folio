export type SourceKind = 'notes' | 'syllabus' | 'exam' | 'practice' | 'recalled' | 'solution'
export interface Page {
  number: number
  text: string
  needsAttention?: boolean
  reason?: string
  details?: string
}
export interface Ref {
  sourceId: string
  page: number
}
export interface ExamQuestion {
  text: string
  page: number
  topic: string
  task: string
  points?: number
  objectiveIds: string[]
}
export interface Source {
  id: string
  name: string
  kind: SourceKind
  pages: Page[]
  fingerprint: string
  examId?: string
  heldOut?: boolean
  questions: ExamQuestion[]
  pdf?: boolean
  sample?: boolean
}
export interface Objective {
  id: string
  title: string
  chapter: string
  lecture?: string
  minutes: number
  refs: Ref[]
  prerequisites: string[]
  missing?: boolean
  bothSkills?: boolean
  manualMinutes?: boolean
  description?: string
  sample?: boolean
  outOfScope?: boolean
  include?: boolean
  /** Comes from an approved study path, whose lessons can also read page images. */
  guided?: boolean
}
export type Skill = 'explain' | 'apply'
export type Origin = 'inline' | 'practice' | 'recap' | 'review' | 'quick'
export interface PlanStep {
  id: string
  part?: string
  exerciseId?: string
  objectiveId?: string
  phase: Origin | 'read' | 'break' | 'oral' | 'pending'
  required: boolean
  seconds: number
  reason?: string
}
export interface Attempt {
  /** First submissions on sampled and control review choices only. */
  choiceDisplay?: 'recall-first' | 'immediate'
  /** Active seconds in this step before revealing the alternatives. */
  beforeOptions?: number
  depth?: import('./scope').DepthLevel
  requiredOutcome?: string
  previewed?: boolean
  details?: import('./scope').Detail[]
  origin?: Origin
  firstSubmission?: boolean
  retryOf?: string
  fingerprint?: string
  answerSet?: string
  knowledge?: string
  scopeRevision?: number
  dueBefore?: string
  linkedObjectiveId?: string
  previousAssistance?: boolean
  id: string
  sessionId: string
  objectiveId: string
  day: string // YYYY-MM-DD
  skill: Skill
  question: string
  answer: string
  feedback: string
  result: 'correct' | 'partial' | 'incorrect' | 'ungraded'
  assisted: boolean
  seconds: number
  refs?: Ref[]
  variation?: boolean
  ai?: boolean
  exerciseId?: string
  /** How sure the student felt before seeing the correction. */
  confidence?: 1 | 2 | 3
  /** What was missing, in a few words. */
  gap?: string
  review?: Review
  response?: Response
  reasonText?: string
}
/** Selected option indexes, gap texts, matched right sides, or ordered steps. */
export interface Response {
  selected?: number[]
  /** One list of selected option indexes per subsequent question in a choice set. */
  moreSelected?: number[][]
  texts?: string[]
  truth?: boolean
}
export interface Review {
  lang: 'it' | 'en'
  criteria: { text: string; met: 'yes' | 'partial' | 'no'; note: string }[]
  english?: {
    clarity: 'clear' | 'understandable' | 'unclear'
    corrections: { original: string; better: string; why: string }[]
    improved: string
  }
}
export interface Course {
  scopes?: import('./scope').ScopeState
  annotations?: import('./annotations').Annotation[]
  name: string
  examDate: string
  minutes: number
  format: string
  objectives: Objective[]
  sources: Source[]
  attempts: Attempt[]
  /** Objectives come from an approved study path instead of one per slide. */
  guided?: boolean
}
export interface Activity {
  objectiveId: string
  minutes: number
  shorter?: boolean
  skill: Skill
  kind: 'new' | 'review' | 'practice'
  reason: string
}
export interface Lesson {
  explanation: string
  example: string
  question: string
  hint: string
  keyPoints: string[]
  refs: Ref[]
  ai?: boolean
}
export interface Feedback {
  result: Attempt['result']
  feedback: string
}
export interface Session {
  id: string
  day: string
  activities: Activity[]
  minutes: number
  index: number
  stage: 'learn' | 'question' | 'feedback'
  assisted: boolean
  hint: boolean
  answer: string
  variant: number
  retry: boolean
  elapsed: number
  stepStarted: number
  lesson?: Lesson
  attemptId?: string
  paused?: boolean
}
export interface Mock {
  sourceId: string
  start: number
  end: number
  answers: string[]
  finished?: number
}
/** In-progress controls for one exercise, including checks embedded in a reading. */
export interface ExerciseInput {
  /** Presence, including zero, means the choices were revealed. */
  beforeOptions?: number
  consulted?: boolean
  draft?: string
  response?: Response
  confidence?: Attempt['confidence']
  hint?: boolean
  retryStarted?: number
  solution?: boolean
}
/** Where the student is in a study path. Answers live in course.attempts. */
export interface Place {
  /** Opt new ordinary review queues in without changing a paused legacy session. */
  optionsPilot?: boolean
  /** Missing for legacy places. The cursor addresses visible steps, excluding embedded checks. */
  plan?: PlanStep[]
  previousPlan?: { plan: PlanStep[]; id?: string }
  remaining?: boolean
  skipped?: string[]
  exposedItems?: string[]
  minutes?: number
  startedAt?: number
  /** Legacy saves only. Study and review estimates never interrupt a step. */
  deadline?: number
  breakAt?: number
  breakUntil?: number
  /** Elapsed time in earlier blocks, excluding explicit exits. */
  elapsedBefore?: number
  exitedAt?: number
  quick?: boolean
  verification?: { day: string; objectiveId: string; latestId: string; due: string }
  timing?: Record<string, number>
  inlineId?: string
  id: string
  kind: 'study' | 'review'
  parts: string[]
  exercises: string[]
  step: number
  seconds: number
  paused?: boolean
  /** Active seconds at entry to this step, on the same clock as seconds. */
  stepStarted?: number
  draft?: string
  inputs?: Record<string, ExerciseInput>
  consulted?: boolean
}
/** A lesson, review or session that was finished, not interrupted. Those finished
 * before durations were saved have no entry, only their attempts. */
export interface Completion {
  /** The id of the place or session, which its attempts keep as sessionId. */
  id: string
  kind: Place['kind'] | 'session'
  reviewOnly?: boolean
  title?: string
  day: string
  /** Active seconds, without pauses. */
  seconds: number
}
export interface Run {
  /** No answers or marks are fabricated when a question is skipped. */
  assistedItems?: string[]
  exposedItems?: string[]
  unfinished?: Record<string, ExerciseInput>
  purpose?: 'baseline' | 'remaining' | 'recap'
  id: string
  kind: Place['kind']
  day: string
  status: 'finished' | 'interrupted' | 'expired'
  seconds: number
  elapsed: number
  planned: number
  steps: PlanStep[]
  timing: Record<string, number>
  missed: string[]
}
export interface Notebook {
  runs?: Run[]
  id: string
  course: Course
  session?: Session
  place?: Place
  mock?: Mock
  sample?: boolean
  time?: { day: string; minutes: number }
  studied?: number
  completions?: Completion[]
}
export interface Workspace {
  current: string
  books: Notebook[]
}
