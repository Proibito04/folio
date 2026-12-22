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
}
export type Skill = 'explain' | 'apply'
export interface Attempt {
  id: string
  sessionId: string
  objectiveId: string
  day: string // YYYY-MM-DD
  skill: Skill
  question: string
  answer: string
  feedback: string
  result: 'correct' | 'incorrect' | 'ungraded'
  assisted: boolean
  seconds: number
  refs?: Ref[]
  variation?: boolean
  ai?: boolean
}
export interface Course {
  name: string
  examDate: string
  minutes: number
  format: string
  objectives: Objective[]
  sources: Source[]
  attempts: Attempt[]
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
export interface Notebook {
  id: string
  course: Course
  session?: Session
  mock?: Mock
  sample?: boolean
  time?: { day: string; minutes: number }
  studied?: number
}
export interface Workspace {
  current: string
  books: Notebook[]
}
