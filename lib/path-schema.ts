import { z } from 'zod'
import { choiceStages, positionDependent, stages, validFollowUpCount } from './choices'
import type { Ref } from './types'
import type { Detail, DepthLevel } from './scope'

// The contract between the models and the app. A model only ever returns this
// JSON. Layout, ids, scores and review dates are decided by application code.
const text = (max: number) => z.string().trim().min(1).max(max)
/** A page as the model cites it, e.g. "S1:12" for page 12 of the first source. */
const pages = z.array(z.string().trim().max(20)).max(40)
const beyond = z.boolean().optional()

// A figure describes a crop of a cited page. Its pixels always come from the
// course, never from a model-supplied link or embedded markup.
const coordinate = z.number().int().min(0).max(1000)
const figureText = (max: number) =>
  text(max).refine(
    (s) => !/<[^>]*>|\/\/|\b(?:www\.|data:image|javascript:)|\]\(/i.test(s),
    'Use plain text without markup or links.',
  )

export const exerciseTypes = [
  'choice',
  'choiceJustify',
  'cloze',
  'match',
  'order',
  'truefalse',
  'open',
  'error',
  'case',
] as const
export type ExerciseType = (typeof exerciseTypes)[number]

export const skeletonOutput = z.object({
  exam: z.string().trim().max(1200).optional(),
  modules: z
    .array(
      z.object({
        lecture: text(140),
        title: text(140),
        goal: text(500),
        parts: z
          .array(
            z.object({
              title: text(140),
              objectives: z
                .array(
                  z.object({
                    title: text(160),
                    description: text(500),
                    apply: z.boolean(),
                    pages: pages.min(1),
                  }),
                )
                .min(1)
                .max(4),
            }),
          )
          .min(1)
          .max(2),
      }),
    )
    .min(1)
    .max(40),
  skipped: z.array(z.object({ pages, reason: text(300) })).max(100),
})

const contentBlocks = [
  z.object({
    type: z.literal('text'),
    title: z.string().trim().max(160).optional(),
    text: text(4000),
    beyond,
  }),
  z.object({ type: z.literal('definition'), term: text(120), text: text(1200), beyond }),
  z.object({ type: z.literal('example'), title: text(160), text: text(3000), beyond }),
  z.object({ type: z.literal('pitfall'), text: text(1200), beyond }),
  z.object({
    type: z.literal('figure'),
    title: figureText(160),
    caption: figureText(800),
    box: z
      .tuple([coordinate, coordinate, coordinate, coordinate])
      .refine(([left, top, right, bottom]) => left < right && top < bottom, 'Use a positive crop area.'),
    beyond: z.literal(false).optional(),
  }),
  z.object({
    type: z.literal('table'),
    title: text(160),
    columns: z.array(text(80)).min(2).max(5),
    rows: z
      .array(z.array(z.string().trim().max(400)))
      .min(1)
      .max(12),
    beyond,
  }),
  z.object({ type: z.literal('code'), title: text(160), code: text(3000), beyond }),
  z.object({
    type: z.literal('flow'),
    title: text(160),
    nodes: z
      .array(z.object({ id: text(30), label: text(90) }))
      .min(2)
      .max(10),
    edges: z
      .array(z.object({ from: text(30), to: text(30), label: z.string().trim().max(60).optional() }))
      .min(1)
      .max(16),
    beyond,
  }),
  z.object({
    type: z.literal('sequence'),
    title: text(160),
    actors: z
      .array(z.object({ id: text(30), label: text(50) }))
      .min(2)
      .max(5),
    messages: z
      .array(z.object({ from: text(30), to: text(30), text: text(120) }))
      .min(1)
      .max(14),
    beyond,
  }),
] as const

// A diagram pointing at a node that does not exist cannot be drawn.
function connected(block: { type: string } & Record<string, unknown>, ctx: z.RefinementCtx) {
  const ids = new Set(((block.nodes ?? block.actors ?? []) as { id: string }[]).map((n) => n.id))
  for (const link of (block.edges ?? block.messages ?? []) as { from: string; to: string }[]) {
    if (!ids.has(link.from) || !ids.has(link.to))
      ctx.addIssue({ code: 'custom', message: `Unknown diagram id in ${link.from} -> ${link.to}` })
  }
}

const citation = z.object({ objective: text(10), pages: pages.min(1) })
const lessonBlock = z
  .intersection(z.discriminatedUnion('type', contentBlocks).superRefine(connected), citation)
  .refine((b) => b.type !== 'figure' || b.pages.length === 1, 'Cite exactly one page per figure.')
export const lessonOutput = z.object({
  blocks: z.array(lessonBlock).min(1).max(40),
  summary: z.array(text(400)).min(1).max(7),
  workedExample: citation.extend({ title: text(160), text: text(3000) }).optional(),
})

/** A ten-question test lists the requirements of every question here. */
export const knowledgeCharLimit = 1500
export const exerciseEvidence = citation.extend({
  slot: text(10),
  lang: z.enum(['it', 'en']),
  knowledge: text(knowledgeCharLimit),
  details: z.array(z.enum(['codes', 'lists', 'versions', 'verbatim', 'values'])).max(5),
  connection: z.number().int().min(1).max(5).optional(),
})

const shared = {
  question: text(1500),
  context: z.string().trim().max(3000).optional(),
  hint: text(500),
  explanation: text(1500),
}
// Older, bilingual lessons keep their English question and key.
const reasoned = {
  ...shared,
  questionEn: text(1500).optional(),
  contextEn: z.string().trim().max(3000).optional(),
  criteria: z.array(text(400)).min(1).max(5),
  model: text(2500),
  modelEn: text(2500).optional(),
}
const unique = (items: string[]) =>
  new Set(items.map((s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '))).size === items.length

const options = z
  .array(z.object({ text: text(500), correct: z.boolean(), why: text(600) }))
  .min(3)
  .max(6)
  .refine((o) => o.some((x) => x.correct) && o.some((x) => !x.correct), 'Mix right and wrong options')
  .refine((o) => unique(o.map((x) => x.text)), 'Options must differ')
const choiceSchema = z.object({ ...shared, options })
const followUpChoice = z
  .object({
    stage: z.enum(stages),
    question: text(450),
    options,
  })
  .refine(
    (item) => !positionDependent(item.question, ...item.options.flatMap((o) => [o.text, o.why])),
    'Never refer to option labels or relative positions',
  )
const independent = (item: z.infer<typeof choiceSchema>) =>
  !positionDependent(
    item.question,
    item.context ?? '',
    item.hint,
    item.explanation,
    ...item.options.flatMap((o) => [o.text, o.why]),
  )
const positionMessage = 'Never refer to option labels or relative positions'

const reserveStages = choiceStages(3)
export const reserveBody = choiceSchema
  .extend({
    type: z.literal('choice'),
    skill: z.enum(['explain', 'apply']),
    lang: exerciseEvidence.shape.lang,
    details: exerciseEvidence.shape.details,
    knowledge: exerciseEvidence.shape.knowledge,
    followUps: z.array(followUpChoice).length(reserveStages.length - 1),
  })
  .refine(independent, positionMessage)
  .refine(
    (item) => item.followUps.every((q, i) => q.stage === reserveStages[i + 1]),
    'Follow the assigned stages in order',
  )
  .refine(
    (item) => [item, ...item.followUps].every((q) => q.options.filter((o) => o.correct).length === 1),
    'Exactly one answer per question',
  )
  .refine((item) => item.skill !== 'apply' || !!item.context, 'An application question requires a scenario')

export const exerciseBody = z.discriminatedUnion('type', [
  choiceSchema
    .extend({
      type: z.literal('choice'),
      followUps: z.array(followUpChoice).refine(validFollowUpCount, 'Use 3, 4, 5 or 10 questions').optional(),
    })
    .refine(
      (item) =>
        item.followUps?.length !== 9 ||
        [item, ...item.followUps].filter((q) => q.options.filter((o) => o.correct).length === 1).length === 5,
      'A ten-question test requires five single-answer and five multiple-answer questions',
    )
    .refine(independent, positionMessage),
  z
    .object({
      type: z.literal('choiceJustify'),
      ...reasoned,
      options: options.refine((o) => o.filter((x) => x.correct).length === 1, 'Exactly one answer'),
    })
    .refine((item) => independent(item) && !positionDependent(...item.criteria, item.model), positionMessage),
  z
    .object({
      type: z.literal('cloze'),
      ...shared,
      text: text(1500),
      gaps: z
        .array(z.object({ answer: text(80), accept: z.array(text(80)).max(8).default([]) }))
        .min(1)
        .max(5),
    })
    .refine((c) => (c.text.match(/_{3,}/g)?.length ?? 0) === c.gaps.length, 'One ___ for each gap'),
  z.object({
    type: z.literal('match'),
    ...shared,
    pairs: z
      .array(z.object({ left: text(200), right: text(300) }))
      .min(3)
      .max(6)
      .refine(
        (p) => unique(p.map((x) => x.left)) && unique(p.map((x) => x.right)),
        'Each side must be unique',
      ),
  }),
  z.object({
    type: z.literal('order'),
    ...shared,
    steps: z.array(text(300)).min(3).max(7).refine(unique, 'Steps must differ'),
  }),
  z.object({ type: z.literal('truefalse'), ...reasoned, answer: z.boolean() }),
  z.object({ type: z.literal('open'), ...reasoned }),
  z.object({ type: z.literal('error'), ...reasoned }),
  z.object({ type: z.literal('case'), ...reasoned }),
])

export const englishOutput = z.object({
  clarity: z.enum(['clear', 'understandable', 'unclear']),
  corrections: z.array(z.object({ original: text(400), better: text(400), why: text(400) })).max(6),
  improved: text(10000),
})

export const gradeOutput = z.object({
  gradable: z.boolean(),
  criteria: z
    .array(
      z.object({
        id: z.string().trim().max(10),
        met: z.enum(['yes', 'partial', 'no']),
        note: z.string().trim().max(600),
      }),
    )
    .max(8),
  feedback: text(1500),
  gap: z.string().trim().max(300).optional(),
  english: englishOutput.optional(),
})
export type GradeOutput = z.infer<typeof gradeOutput>

export const clarification = z.object({ reply: text(1800) })
const question = text(600)
export const followUp = z.object({
  question,
  history: z.array(clarification.extend({ question })).max(4),
  studentAnswer: text(10000),
  result: z.enum(['correct', 'partial', 'incorrect', 'ungraded']),
  feedback: text(4000).optional(),
  review: z
    .object({
      lang: z.enum(['it', 'en']),
      criteria: z.array(z.object({ note: z.string().max(600) })).max(5),
      english: gradeOutput.shape.english,
    })
    .optional(),
  revealed: z.boolean(),
})
export type FollowUp = z.infer<typeof followUp>

export interface Slot {
  /** Added on request to a published part with its own existing time budget. */
  supplement?: true
  /** Number of questions in one locally graded exercise. Omitted on standalone checks. */
  choiceCount?: 3 | 4 | 5 | 10
  /** Absent on legacy items, whose option indexes and bilingual fields are immutable. */
  purpose?: 'inline' | 'core' | 'reserve' | 'recap' | 'joint' | 'consolidation'
  seconds?: number
  required?: boolean
  lang?: 'it' | 'en'
  knowledge?: string
  details?: Detail[]
  depth?: DepthLevel
  scopeRevision?: number
  replacementFor?: string
  previewed?: boolean
  linkedObjectiveId?: string
  linkedRevision?: number
  connection?: number
  id: string
  objectiveId: string
  skill: 'explain' | 'apply'
  difficulty: number
  type: ExerciseType
  focus: string
  refs: Ref[]
}
type ContentBlock = z.infer<(typeof contentBlocks)[number]>
export type Block = (ContentBlock | { type: 'check'; slot: Slot }) & { refs?: Ref[]; objectiveId?: string }
export interface LessonContent {
  blocks: Block[]
  workedExample?: { title: string; text: string; refs?: Ref[]; objectiveId?: string }
  summary: string[]
  practice: Slot[]
}
export type ExerciseBody = z.infer<typeof exerciseBody>
/** An exercise keeps the id of the placeholder it fills. */
export type Exercise = Omit<Slot, 'type'> & ExerciseBody & { quick?: boolean }
export type ReasonedExercise = Extract<Exercise, { criteria: string[] }>
