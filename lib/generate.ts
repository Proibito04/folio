import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { infer, InferError } from './auth'
import { database } from './local'
import { choiceItems, choiceStages, quickView, shuffleOptions } from './choices'
import { isBriefJustification } from './justification'
import { applyEnglishCorrections } from './english'
import {
  compatible,
  effectiveScope,
  missingObjectives,
  practiceGaps,
  practiceNeeds,
  scopedContents,
  scopeSignature,
} from './scope'
import { planGeneration, plannedSlot, supplementalTests, unchangedScope } from './generation-plan'
import { integrateLectures, pairDrafts, unassignedPages, unassignedReason } from './lectures'
import { itemIdentity } from './session'
import { repairSymbols } from './materials'
import { eligibleQuestion, eligibleSource, teaches, teachingPage } from './source-eligibility'
import { statusFor } from './planner'
import { localDay } from './dates'
import {
  clarificationPrompt,
  englishPrompt,
  exercisesPrompt,
  figurePrompt,
  gradePrompt,
  lessonPrompt,
  skeletonPrompt,
} from './prompts'
import {
  englishOutput,
  clarification,
  exerciseBody,
  exerciseEvidence,
  reserveBody,
  gradeOutput,
  lessonOutput,
  skeletonOutput,
  type Exercise,
  type FollowUp,
  type Block,
  type ReasonedExercise,
  type Slot,
} from './path-schema'
import type {
  Contents,
  Generation,
  Job,
  JobError,
  Lang,
  PartContent,
  PathModule,
  PathObjective,
  PathPart,
  Role,
  StudyPath,
} from './path'
import type { Course, Page, Ref, Workspace } from './types'

const emptyPath: StudyPath = {
  models: {},
  efforts: {},
  lang: 'it',
  exam: '',
  covered: [],
  skipped: [],
  modules: [],
}

function notebookOf(book: string) {
  const row = database().prepare('SELECT data FROM state WHERE id=1').get()
  const workspace: Workspace | undefined = row && JSON.parse(row.data as string)
  const found = workspace?.books.find((b) => b.id === book)
  if (!found) throw Error('Corso non trovato. Ricarica la pagina.')
  return found
}
export function courseOf(book: string): Course {
  return repairSymbols(notebookOf(book).course)
}
export function readPath(book: string): StudyPath {
  const row = database().prepare('SELECT data FROM paths WHERE book=?').get(book)
  return row ? { ...emptyPath, ...JSON.parse(row.data as string) } : emptyPath
}
// Synchronous read and write, so an edit made while a lesson is being
// generated is never overwritten by the job.
export function editPath(book: string, change: (path: StudyPath) => StudyPath) {
  const next = change(readPath(book))
  database()
    .prepare('INSERT INTO paths VALUES(?,?) ON CONFLICT(book) DO UPDATE SET data=excluded.data')
    .run(book, JSON.stringify(next))
  return next
}
// The browser polls for readiness every 2.5 seconds while jobs run. Keep
// full JSON documents in SQLite until the set of ready parts changes.
export function readyParts(book: string): string[] {
  return database()
    .prepare("SELECT part FROM contents WHERE book=? AND json_extract(data, '$.pending') IS NOT 1")
    .all(book)
    .map((row) => row.part as string)
}
export function readContents(book: string): Contents {
  const rows = database().prepare('SELECT part,data FROM contents WHERE book=?').all(book)
  return Object.fromEntries(
    rows.flatMap((r) => {
      const content = JSON.parse(r.data as string) as PartContent & { pending?: boolean }
      return content.pending ? [] : [[r.part, content]]
    }),
  )
}
export function dropContents(parts: string[]) {
  const remove = database().prepare('DELETE FROM contents WHERE part=?')
  for (const part of parts) remove.run(part)
}
export function savedImages(course: Course) {
  return database()
    .prepare('SELECT source,page FROM images')
    .all()
    .filter((r) => teachingPage(course, { sourceId: r.source as string, page: Number(r.page) }))
    .map((r) => r.source + ':' + r.page)
}
export function saveImage(source: string, page: number, data: Uint8Array) {
  database().prepare('INSERT OR REPLACE INTO images VALUES(?,?,?)').run(source, page, data)
}

const pageText = (p: Page) => [p.text, p.details].filter(Boolean).join('\n').trim()

/** Short page ids keep long identifiers out of the prompt and out of the answers. */
function citations(course: Course) {
  const sources = course.sources
    .filter((s) => teaches(s) && eligibleSource(course, s))
    .map((s) => ({
      ...s,
      pages: s.pages.filter((p) => teachingPage(course, { sourceId: s.id, page: p.number })),
    }))
  const numbers = new Map(sources.map((s, i) => [s.id, i + 1]))
  const label = (ref: Ref) => 'S' + (numbers.get(ref.sourceId) ?? 0) + ':' + ref.page
  const byLabel = new Map(
    sources.flatMap((s) =>
      s.pages.map((p) => {
        const ref = { sourceId: s.id, page: p.number }
        return [label(ref), ref] as const
      }),
    ),
  )
  const refs = (labels: string[]) => [...new Set(labels)].flatMap((l) => byLabel.get(l) ?? [])
  return { sources, label, refs }
}

function imagesFor(course: Course, refs: Ref[], label: (ref: Ref) => string, limit: number) {
  const select = database().prepare('SELECT data FROM images WHERE source=? AND page=?')
  const images: (Image & { pageId: string })[] = []
  for (const ref of refs) {
    if (images.length >= limit) break
    if (!teachingPage(course, ref)) continue
    const data = select.get(ref.sourceId, ref.page)?.data
    if (!(data instanceof Uint8Array) || data[0] !== 0xff || data[1] !== 0xd8) continue
    const pageId = label(ref)
    images.push({
      pageId,
      label: 'Image of page ' + pageId,
      url: 'data:image/jpeg;base64,' + Buffer.from(data).toString('base64'),
    })
  }
  return images
}

async function call(
  role: Role,
  path: StudyPath,
  instructions: string,
  input: string,
  images: Image[],
  signal?: AbortSignal,
  guard?: () => void,
) {
  const effort = path.efforts[role]
  // Deep reasoning on a whole lesson can take longer than the usual seven minutes.
  const timeout = effort && ['high', 'xhigh', 'max'].includes(effort) ? 1200000 : 420000
  for (let attempt = 0; ; attempt++) {
    try {
      guard?.()
      const background =
        role === 'exercises' || instructions === lessonPrompt || instructions === skeletonPrompt
      const options = { model: path.models[role], effort, images, timeout, signal, background, guard }
      const prompt =
        instructions === lessonPrompt && images.length ? instructions + figurePrompt : instructions
      const response = await infer(prompt, input, options)
      guard?.()
      return response.text
    } catch (error) {
      if (!(error instanceof InferError)) throw error
      const unsupported = error.code === 'subscription_sharing_unsupported_capability'
      if (images.length && (unsupported || [400, 413, 415].includes(error.status ?? 0))) {
        // Only this request falls back to text. A different account, model or
        // smaller batch may accept images. The validator sees the same list.
        images.length = 0
      } else if (error.status === 503 && attempt < 2) await wait(4000 * (attempt + 1), undefined, { signal })
      else throw error
    }
  }
}
type Image = { label: string; url: string }

function parse<T>(schema: z.ZodType<T>, text: string) {
  const start = text.indexOf('{')
  try {
    return schema.safeParse(JSON.parse(text.slice(start, text.lastIndexOf('}') + 1)))
  } catch {
    return schema.safeParse(undefined)
  }
}
/** Ask for JSON, check it, and give the model one chance to repair it. */
export async function ask<T>(
  schema: z.ZodType<T>,
  role: Role,
  path: StudyPath,
  instructions: string,
  data: unknown,
  { images = [], signal, guard }: { images?: Image[]; signal?: AbortSignal; guard?: () => void } = {},
): Promise<T> {
  const input = JSON.stringify(data)
  const text = await call(role, path, instructions, input, images, signal, guard)
  const first = parse(schema, text)
  if (first.success) return first.data
  const problems = first.error.issues
    .slice(0, 12)
    .map((i) => i.path.join('.') + ': ' + i.message)
    .join('\n')
  const repair =
    input +
    '\n\nYour previous reply was rejected by the validator.\nPrevious reply:\n' +
    text.slice(0, 60000) +
    '\nProblems:\n' +
    problems +
    '\nReturn the complete corrected JSON.'
  const second = parse(schema, await call(role, path, instructions, repair, images, signal, guard))
  if (second.success) return second.data
  throw Error('Il modello ha restituito un contenuto non valido per due volte. Riprova.')
}

export async function makeSkeleton(book: string, extend: boolean, recover = false) {
  const course = courseOf(book)
  const path = readPath(book)
  const { sources, label, refs } = citations(course)
  if (recover && !extend) throw Error('Il recupero può solo aggiungere materiale al percorso.')
  if (!extend && path.modules.length)
    throw Error('Il percorso esiste già. Ricarica prima di aggiungere pagine.')
  const missing = new Set(recover ? unassignedPages(course, path).map(label) : [])
  const wanted = recover
    ? sources
        .map((s) => ({
          ...s,
          pages: s.pages.filter((p) => missing.has(label({ sourceId: s.id, page: p.number }))),
        }))
        .filter((s) => s.pages.length)
    : sources.filter((s) => !extend || !path.covered.includes(s.id))
  if (!wanted.length) throw Error('Non ci sono nuovi materiali da aggiungere al percorso.')
  const all = wanted.flatMap((s) => s.pages.map((page) => ({ source: s, page })))
  const allowed = new Set(all.map(({ source, page }) => label({ sourceId: source.id, page: page.number })))
  const fromOutline = (pages: string[]) => refs(pages.filter((p) => allowed.has(p)))
  // Planning needs the gist of each page. Lessons receive the whole text later.
  const room = Math.max(200, Math.min(2500, Math.floor(260000 / all.length)))
  const flagged = all
    .filter(({ page }) => page.needsAttention && !page.details?.trim())
    .map(({ source, page }) => ({ sourceId: source.id, page: page.number }))
  const guard = () => {
    if (!path.consent || path.consent !== readPath(book).consent) throw Error('Autorizzazione revocata.')
    const current = courseOf(book)
    for (const { source, page } of all) checkPage(course, current, { sourceId: source.id, page: page.number })
  }
  const output = await ask(
    recover
      ? skeletonOutput.extend({ modules: z.array(skeletonOutput.shape.modules.element).max(40) })
      : skeletonOutput,
    'teach',
    path,
    skeletonPrompt,
    {
      course: course.name,
      examFormat: course.format,
      existing: extend ? path.modules.map(({ title, lecture }) => ({ title, lecture })) : [],
      recover,
      sources: wanted.map((s) => ({
        name: s.name,
        kind: s.kind,
        pages: s.pages.map((p) => ({
          id: label({ sourceId: s.id, page: p.number }),
          text: pageText(p).slice(0, room),
        })),
      })),
    },
    { images: imagesFor(course, flagged, label, 24), guard },
  )
  guard()
  const modules = pairDrafts(
    output.modules.flatMap((m): PathModule[] => {
      const parts = m.parts.flatMap((p): PathPart[] => {
        // An objective without a real page has nothing to be checked against.
        const objectives = p.objectives
          .map((o) => ({
            id: randomUUID(),
            title: o.title,
            description: o.description,
            apply: o.apply,
            refs: fromOutline(o.pages),
          }))
          .filter((o) => o.refs.length)
        return objectives.length ? [{ id: randomUUID(), title: p.title, objectives }] : []
      })
      return parts.length
        ? [{ id: randomUUID(), lecture: m.lecture, title: m.title, goal: m.goal, parts }]
        : []
    }),
  )
  const used = new Set(
    modules.flatMap((m) => m.parts.flatMap((p) => p.objectives.flatMap((o) => o.refs.map(label)))),
  )
  const skipped = output.skipped
    .map((s) => ({ reason: s.reason, refs: fromOutline(s.pages).filter((r) => !used.has(label(r))) }))
    .filter((s) => s.refs.length)
  // Pages the model neither used nor explained stay visible to the student.
  const explained = new Set(skipped.flatMap((s) => s.refs.map(label)))
  const forgotten = all
    .map(({ source, page }) => ({ sourceId: source.id, page: page.number }))
    .filter((r) => !used.has(label(r)) && !explained.has(label(r)))
  if (!modules.length && !(recover && !forgotten.length && skipped.length))
    throw Error('Il modello non ha collegato i moduli alle pagine. Riprova.')
  if (forgotten.length) skipped.push({ reason: unassignedReason, refs: forgotten })

  editPath(book, (current) => ({
    ...current,
    exam: recover ? current.exam : output.exam || (extend ? current.exam : ''),
    covered: recover ? current.covered : [...(extend ? current.covered : []), ...wanted.map((s) => s.id)],
    skipped: [
      ...(extend ? current.skipped.filter((s) => !recover || s.reason !== unassignedReason) : []),
      ...skipped,
    ],
    modules: extend ? integrateLectures(course, current.modules, modules) : modules,
  }))
}

function partPages(course: Course, part: PathPart) {
  const seen = new Set<string>()
  return part.objectives
    .flatMap((o) => o.refs)
    .flatMap((ref) => {
      const page = teachingPage(course, ref)?.page
      const key = ref.sourceId + ':' + ref.page
      if (!page || seen.has(key)) return []
      seen.add(key)
      return [{ ref, page }]
    })
}

function checkPage(original: Course, current: Course, ref: Ref) {
  const before = teachingPage(original, ref)
  const after = teachingPage(current, ref)
  if (
    !before ||
    !after ||
    before.source.fingerprint !== after.source.fingerprint ||
    before.page.text !== after.page.text ||
    before.page.details !== after.page.details
  )
    throw Error('Una fonte è cambiata. Controlla i materiali del modulo.')
}

/** A renewed authorisation cannot resume work started under an earlier one.
 * Bind both stages, retries and final writes to the original source pages. */
function moduleRequest(book: string, path: StudyPath, module: PathModule, part: PathPart, slots: Slot[]) {
  const course = courseOf(book)
  const refs = [...part.objectives.flatMap((o) => o.refs), ...slots.flatMap((s) => s.refs)]
  const guard = () => {
    const next = readPath(book)
    if (!path.consent || path.consent !== next.consent || !next.modules.some((m) => m.id === module.id))
      throw Error('Generazione interrotta. Verifica corso e autorizzazione.')
    const current = courseOf(book)
    if (!slots.every((slot) => unchangedScope(current, slot)))
      throw Error('La profondità è cambiata. Genera solo le parti mancanti.')
    for (const ref of refs) checkPage(course, current, ref)
    return current
  }
  guard()
  return { course, path, guard }
}

async function makeLesson(
  { course, path, guard }: ReturnType<typeof moduleRequest>,
  module: PathModule,
  part: PathPart,
  slots: Slot[],
): Promise<PartContent> {
  const { label, refs } = citations(course)
  const pages = partPages(course, part)
  // Give likely diagrams and scans priority within the existing image budget.
  // Keep the text in the original teaching order.
  const images = imagesFor(
    course,
    pages
      .toSorted((a, b) => Number(!!b.page.needsAttention) - Number(!!a.page.needsAttention))
      .map((p) => p.ref),
    label,
    14,
  )
  const objectives = part.objectives.map((o, i) => ({
    id: 'O' + (i + 1),
    title: o.title,
    description: o.description,
    apply: o.apply && effectiveScope(course, o.id).depth !== 'concept',
    scope: effectiveScope(course, o.id),
    pages: o.refs.map(label),
  }))
  // Even a repair can fall back to text after a first reply included figures.
  // Keep the explanation and validate it independently of any stale crops.
  const availableLesson = lessonOutput.transform((lesson) =>
    images.length ? lesson : { ...lesson, blocks: lesson.blocks.filter((b) => b.type !== 'figure') },
  )
  const schema = availableLesson.superRefine((lesson, context) => {
    const blocks = [...lesson.blocks, ...(lesson.workedExample ? [lesson.workedExample] : [])]
    for (const [index, block] of blocks.entries()) {
      const objective = objectives.find((o) => o.id === block.objective)
      if (!objective || block.pages.some((page) => !objective.pages.includes(page)))
        context.addIssue({ code: 'custom', message: 'Use only page IDs provided for the block objective.' })
      if ('type' in block && block.type === 'figure') {
        const previous = lesson.blocks[index - 1]
        if (previous?.objective !== block.objective || previous.type === 'figure')
          context.addIssue({ code: 'custom', message: 'Place each figure after its own teaching passage.' })
        if (!images.some((image) => image.pageId === block.pages[0]))
          context.addIssue({ code: 'custom', message: 'Cite an attached page image or omit the figure.' })
      }
    }
    for (const objective of objectives) {
      const own = lesson.blocks.filter((b) => b.objective === objective.id)
      if (!own.some((b) => !b.beyond && (b.type === 'text' || b.type === 'definition')))
        context.addIssue({
          code: 'custom',
          message: 'Teach ' + objective.id + ' in a source-backed text or definition block.',
        })
      if (objective.apply && !own.some((b) => b.type === 'example'))
        context.addIssue({ code: 'custom', message: 'Include a required worked example for ' + objective.id })
      if (objective.scope.depth === 'concept') {
        const prose = own.filter((b) => b.type !== 'figure')
        const figures = own.filter((b) => b.type === 'figure')
        if (
          prose.length > 2 ||
          !prose.some((b) => b.type === 'example') ||
          prose.some((b) => !('text' in b) || b.text.length > 650) ||
          lesson.workedExample?.objective === objective.id ||
          figures.length > 1 ||
          figures.some((b) => b.caption.length > 180)
        )
          context.addIssue({
            code: 'custom',
            message:
              'For concepts use a brief explanation, one example and at most one figure with a caption of up to 180 characters.',
          })
      }
    }
    const words = lesson.blocks
      .map((b) => JSON.stringify(b))
      .join(' ')
      .split(/\s+/).length
    if (words > 2500) context.addIssue({ code: 'custom', message: 'Limit essential prose to 2500 words.' })
  })
  const output = await ask(
    schema,
    'teach',
    path,
    lessonPrompt,
    {
      course: course.name,
      exam: path.exam || course.format,
      module: { lecture: module.lecture, title: module.title, goal: module.goal },
      part: part.title,
      otherParts: path.modules.flatMap((m) =>
        m.parts
          .filter(
            (p) =>
              p.id !== part.id && p.objectives.every((o) => o.refs.every((r) => teachingPage(course, r))),
          )
          .map((p) => ({ module: m.title, part: p.title, objectives: p.objectives.map((o) => o.title) })),
      ),
      objectives,
      pages: pages.map(({ ref, page }) => ({ id: label(ref), text: pageText(page).slice(0, 6000) })),
    },
    { images, guard },
  )
  const locate = <T extends { objective: string; pages: string[] }>({ objective, pages, ...block }: T) => ({
    ...block,
    objectiveId: part.objectives[objectives.findIndex((o) => o.id === objective)].id,
    refs: refs(pages),
  })
  const blocks: Block[] = output.blocks.map((block) => {
    const { objective, pages, ...content } = block
    return { ...content, ...locate({ objective, pages }) }
  })
  for (const slot of slots.filter((s) => s.purpose === 'inline')) {
    const after = blocks.findLastIndex((b) => b.objectiveId === slot.objectiveId)
    blocks.splice(after + 1, 0, { type: 'check', slot })
  }
  return {
    generation: {
      version: module.generation!.version,
      lang: module.generation!.lang,
      parts: module.generation!.parts,
    },
    images: images.length,
    exercises: [],
    lesson: {
      summary: output.summary,
      blocks,
      workedExample: output.workedExample && locate(output.workedExample),
      practice: slots.filter((s) => s.purpose !== 'inline'),
    },
  }
}

function identities(e: Exercise) {
  if (e.type !== 'choice' || !e.followUps) return [itemIdentity(e)]
  return choiceItems(e).map(({ question, options }) =>
    itemIdentity({ ...e, question, options, followUps: undefined }),
  )
}

/** Reject duplicates inside a set and against other slots, including reserves. */
function duplicate(exercise: Exercise, others: Exercise[]) {
  const prior = others.flatMap(identities)
  for (const id of identities(exercise)) {
    if (
      prior.some(
        (old) => old.fingerprint === id.fingerprint || (!!id.answerSet && old.answerSet === id.answerSet),
      )
    )
      return true
    prior.push(id)
  }
  return false
}

/** Only the joint slot sees the extra excerpt in part B. Never include a
 * different lesson, its answer keys, or the student's previous work. */
function jointSources(course: Course, module: PathModule, slot: Slot) {
  if (!slot.linkedObjectiveId) return
  const { label } = citations(course)
  return slot.refs.map((ref, i) => {
    const objective = module.parts[i].objectives.find(
      (o) => o.id === (i ? slot.objectiveId : slot.linkedObjectiveId),
    )!
    const { page } = teachingPage(course, ref)!
    return {
      objective: objective.title,
      scope: effectiveScope(course, objective.id),
      page: label(ref),
      text: pageText(page).slice(0, 700),
    }
  })
}

function pastQuestions(course: Course, part: PathPart) {
  return course.sources
    .filter((s) => eligibleSource(course, s) && ['exam', 'practice', 'recalled'].includes(s.kind))
    .flatMap((s) =>
      s.questions
        .filter(
          (q) =>
            q.objectiveIds.some((id) => part.objectives.some((o) => o.id === id)) &&
            eligibleQuestion(course, s, q),
        )
        .map((q) => ({ sourceId: s.id, page: q.page, text: q.text.slice(0, 400) })),
    )
    .slice(0, 4)
}

async function makeExercises(
  book: string,
  request: ReturnType<typeof moduleRequest>,
  module: PathModule,
  part: PathPart,
  draft: PartContent,
  slots: Slot[],
  checkpoint?: (exercises: Exercise[]) => void,
): Promise<Exercise[]> {
  const { course, path } = request
  const { label, refs } = citations(course)
  const lang = slots[0].lang
  const past = pastQuestions(course, part)
  const blocks = draft.lesson.blocks.filter((b) => b.type !== 'check')
  const draftRefs = [...blocks.flatMap((b) => b.refs ?? []), ...draft.exercises.flatMap((e) => e.refs)]
  const guard = () => {
    const current = request.guard()
    for (const ref of draftRefs) checkPage(course, current, ref)
    if (JSON.stringify(pastQuestions(current, part)) !== JSON.stringify(past))
      throw Error('Le domande di esame sono cambiate. Verifica i materiali del modulo.')
  }
  const made = new Map(draft.exercises.map((e) => [e.id, e]))
  const previous = Object.entries(readContents(book))
    .filter(([id]) => id !== part.id)
    .flatMap(([, c]) => c.exercises)
    .filter((e) => part.objectives.some((o) => o.id === e.objectiveId))
  const descriptor = (s: Slot) => {
    const index = part.objectives.findIndex((o) => o.id === s.objectiveId)
    return {
      slot: 'K' + (slots.indexOf(s) + 1),
      type: s.type,
      skill: s.skill,
      difficulty: s.difficulty,
      choiceCount: s.choiceCount,
      stages: s.choiceCount && choiceStages(s.choiceCount, s.depth === 'concept'),
      purpose: s.purpose,
      seconds: s.seconds,
      objective: part.objectives[index].title,
      goal: part.objectives[index].description,
      objectiveId: 'O' + (index + 1),
      scope: effectiveScope(course, s.objectiveId),
      focus: s.focus,
      pages: s.refs.map(label),
      jointOnly: jointSources(course, module, s),
    }
  }
  // The next round has to know why an exercise was refused, or it repeats the mistake.
  const rejected = new Map<string, string[]>()
  const collected = () => slots.flatMap((slot) => made.get(slot.id) ?? [])
  for (let round = 0; round < 2; round++) {
    const open = slots.filter((s) => !made.has(s.id))
    if (!open.length || (round && !open.some((s) => s.required))) break
    const response = await ask(
      z.object({ exercises: z.array(z.unknown()).max(40) }),
      'exercises',
      path,
      exercisesPrompt,
      {
        course: course.name,
        language: lang,
        exam: path.exam || course.format,
        pastQuestions: past.map((q) => q.text),
        // Exercises must be answerable without the illustration or its caption.
        lesson: blocks.filter((b) => b.type !== 'figure').map(({ refs, objectiveId, ...block }) => block),
        pages: partPages(course, part).map(({ ref, page }) => ({
          id: label(ref),
          text: pageText(page).slice(0, 2500),
        })),
        slots: open.map((slot) => ({ ...descriptor(slot), rejected: rejected.get(slot.id) })),
        avoid: [...made.values()].flatMap((e) =>
          (e.type === 'choice' ? choiceItems(e) : [e]).map((q) => q.question.slice(0, 140)),
        ),
      },
      { guard },
    )
    guard()
    // Traverse planned slots first. If an optional reserve repeats a required
    // item it is the reserve we drop, regardless of provider response order.
    for (const slot of open) {
      const expected = descriptor(slot)
      const item = response.exercises.find(
        (e) => typeof e === 'object' && e && 'slot' in e && e.slot === expected.slot,
      )
      const reject = (...reasons: string[]) => rejected.set(slot.id, reasons)
      if (!item) {
        reject('No exercise was returned for this slot.')
        continue
      }
      const evidence = exerciseEvidence.safeParse(item)
      const body = exerciseBody.safeParse(item)
      if (!evidence.success || !body.success) {
        const issues = [...(evidence.error?.issues ?? []), ...(body.error?.issues ?? [])]
        reject(...issues.slice(0, 8).map((i) => i.path.join('.') + ': ' + i.message))
        continue
      }
      const { objective, pages, knowledge, details, connection } = evidence.data
      const data = body.data
      if (slot.type !== data.type) {
        reject('Use the assigned type.')
        continue
      }
      if (
        objective !== expected.objectiveId ||
        evidence.data.lang !== lang ||
        pages.some((page) => !expected.pages.includes(page))
      ) {
        reject('Use the objective, language and page IDs assigned to the slot.')
        continue
      }
      if (data.type === 'choiceJustify' && !isBriefJustification(data.model, evidence.data.lang)) {
        reject('Write model as one short sentence within the stated limits.')
        continue
      }
      if (data.type === 'choice') {
        const stages = expected.stages ?? ['recognise']
        const rest = data.followUps ?? []
        if (rest.length !== stages.length - 1 || rest.some((q, i) => q.stage !== stages[i + 1])) {
          reject('Write exactly one question per assigned stage, in order.')
          continue
        }
      }
      if ('criteria' in data && (data.questionEn || data.contextEn || data.modelEn)) {
        reject('Do not include translations.')
        continue
      }
      if ((slot.skill === 'apply' || slot.depth === 'advanced') && !data.context) {
        reject('Include a scenario in context.')
        continue
      }
      if (
        slot.purpose === 'joint' &&
        (!('criteria' in data) ||
          !connection ||
          !data.criteria[connection - 1] ||
          expected.pages.some((p) => !pages.includes(p)))
      ) {
        reject('Cite both pages and give the position of the criterion that connects them.')
        continue
      }
      const exercise: Exercise = {
        ...slot,
        ...data,
        knowledge,
        details,
        connection,
        refs: refs(pages),
        ...(slot.purpose === 'inline' ? { quick: true } : {}),
      }
      if (!compatible(course, exercise)) {
        reject('It tests details outside the approved scope, such as numbers of standards or exact wording.')
        continue
      }
      if (duplicate(exercise, [...made.values(), ...previous])) {
        reject('It repeats a question or a set of options, inside this exercise or from another one.')
        continue
      }
      if ('options' in exercise) exercise.options = shuffleOptions(exercise.options)
      if (exercise.type === 'choice' && exercise.followUps)
        for (const item of exercise.followUps) item.options = shuffleOptions(item.options)
      made.set(slot.id, exercise)
      rejected.delete(slot.id)
    }
    // Reasons only. Course text and answers never reach the log.
    for (const slot of open)
      if (rejected.has(slot.id))
        console.warn(`Exercise refused (${slot.purpose} ${slot.type}):`, rejected.get(slot.id)!.join(' '))
    checkpoint?.(collected())
  }
  if (slots.some((s) => s.required && !made.has(s.id)))
    throw Error('Mancano esercizi essenziali. Riprova per completare solo quelli mancanti.')
  return collected()
}

/** Freeze the language, order, stable IDs, purposes and timing at enqueue.
 * A later course preference change only invalidates plans for affected parts. */
export function captureGeneration(book: string, id: string, lang?: Lang): Generation {
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === id)
  if (!module) throw Error('Modulo non trovato. Ricarica la pagina.')
  const generation = planGeneration(courseOf(book), module, module.generation?.lang ?? lang ?? path.lang)
  if (JSON.stringify(generation) !== JSON.stringify(module.generation))
    editPath(book, (current) => ({
      ...current,
      lang: lang ?? current.lang,
      modules: current.modules.map((m) => (m.id === id ? { ...m, generation } : m)),
    }))
  return generation
}

function savePart(book: string, part: string, content: PartContent, pending = false) {
  database()
    .prepare('INSERT OR REPLACE INTO contents VALUES(?,?,?)')
    .run(part, book, JSON.stringify(pending ? { ...content, pending: true } : content))
}

export async function makeModule(
  book: string,
  id: string,
  progress: (label: string) => void,
  requested?: Generation,
) {
  const generation = requested ?? captureGeneration(book, id)
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === id)
  if (!module) throw Error('Modulo non trovato. Ricarica la pagina.')
  const contents = readContents(book)
  const missing = module.parts.filter((p) => !contents[p.id])
  const phase = new Map(missing.map((p) => [p.id, 'lesson' as 'lesson' | 'exercises' | 'done']))
  const report = () => {
    const now = [...phase.values()]
    const done = now.filter((p) => p === 'done').length
    progress(
      (now.includes('lesson') ? 'Scrivo le lezioni' : 'Preparo gli esercizi') +
        (now.length > 1 && done ? ' · ' + done + ' parte pronta su ' + now.length : ''),
    )
  }
  report()
  const results = await Promise.allSettled(
    missing.map(async (part) => {
      const slots = generation.slots![part.id]
      const request = moduleRequest(book, path, module, part, slots)
      // A restart must not rebill a valid lesson or reshuffle a partial result.
      const row = database().prepare('SELECT data FROM contents WHERE book=? AND part=?').get(book, part.id)
      const previous: PartContent | undefined = row && JSON.parse(row.data as string)
      const samePlan = previous?.lesson.practice.some((s) => slots.some((slot) => slot.id === s.id))
      const draft = previous && samePlan ? previous : await makeLesson(request, module, part, slots)
      request.guard()
      const { generation: format, images, lesson } = draft
      const checkpoint = (exercises: Exercise[]) =>
        savePart(book, part.id, { generation: format, images, lesson, exercises }, true)
      checkpoint(draft.exercises)
      phase.set(part.id, 'exercises')
      report()
      const exercises = await makeExercises(book, request, module, part, draft, slots, checkpoint)
      request.guard()
      const filled = new Set(exercises.map((e) => e.id))
      savePart(book, part.id, {
        generation: format,
        images,
        exercises,
        lesson: {
          ...lesson,
          practice: lesson.practice.filter((slot) => filled.has(slot.id)),
        },
      })
      phase.set(part.id, 'done')
      report()
    }),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

function replacementSlot(course: Course, objective: PathObjective, lang: Lang) {
  const slot = plannedSlot(course, objective, lang, 'core', 'choice', 60, true)
  slot.replacementFor = scopeSignature(course, objective.id)
  return slot
}

/** Re-read before appending, so a concurrent reserve and all original keys,
 * annotation offsets and past answers survive the update. */
function publishPractice(book: string, part: string, slots: Slot[], additions: Exercise[]) {
  const latest = checkAdditions(book, part, additions)
  const { lesson } = latest
  const filled = slots.filter((s) => additions.some((e) => e.id === s.id))
  const check = filled.find((s) => s.purpose === 'inline')
  savePart(book, part, {
    ...latest,
    exercises: [...latest.exercises, ...additions],
    lesson: {
      ...lesson,
      blocks: check ? [...lesson.blocks, { type: 'check', slot: check }] : lesson.blocks,
      practice: [...lesson.practice, ...filled.filter((s) => s !== check)],
    },
  })
}

/** Repair published parts only. A test can itself cover one missing objective.
 * Save accepted questions each round so retrying requests only the gaps left. */
export async function repairPractice(book: string, moduleId: string) {
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === moduleId)
  if (!module) throw Error('Modulo non trovato. Ricarica la pagina.')
  const course = courseOf(book)
  const raw = readContents(book)
  const active = scopedContents(course, raw)
  const results = await Promise.allSettled(
    module.parts.map(async (part, index) => {
      const gaps = practiceGaps(course, part, index === 0, raw, active)
      if (!gaps) return
      const content = raw[part.id]
      const lang = content.generation?.lang ?? module.generation?.lang ?? path.lang
      const slots =
        gaps.test || gaps.inline
          ? supplementalTests(course, module, part, lang).filter((slot) =>
              slot.purpose === 'inline' ? gaps.inline : gaps.test,
            )
          : []
      const test = slots.find((s) => s.choiceCount === 10)
      for (const objective of gaps.objectives) {
        if (
          test?.objectiveId === objective.id &&
          (!objective.apply || test.depth === 'concept' || test.skill === 'apply')
        )
          continue
        slots.push(replacementSlot(course, objective, lang))
      }
      const request = moduleRequest(book, path, module, part, slots)
      const saved = new Set<string>()
      await makeExercises(book, request, module, part, content, slots, (accepted) => {
        const fresh = accepted.filter((e) => !saved.has(e.id))
        if (!fresh.length) return
        request.guard()
        publishPractice(book, part.id, slots, fresh)
        for (const e of fresh) saved.add(e.id)
      })
    }),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

/** Publish all additions to a chapter together. Keep the saved teaching
 * blocks, original keys and generation snapshot intact. */
export async function addPracticeTests(book: string, moduleId: string) {
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === moduleId)
  if (!module) throw Error('Modulo non trovato. Ricarica la pagina.')
  const original = readContents(book)
  const course = courseOf(book)
  const active = scopedContents(course, original)
  const updates: (() => void)[] = []
  const checkSession = () => {
    const place = notebookOf(book).place
    if (place && module.parts.some((p) => place.parts.includes(p.id)))
      throw Error('Completa la sessione in corso prima di aggiungere il test.')
  }
  checkSession()
  for (const part of module.parts) {
    const content = original[part.id]
    if (!content) throw Error('Completa la generazione del modulo prima di aggiungere il test.')
    const needs = practiceNeeds(active[part.id], part.id === module.parts[0].id)
    if (!needs.test && !needs.inline) continue
    const lang = content.generation?.lang ?? module.generation?.lang ?? path.lang
    const slots = supplementalTests(course, module, part, lang).filter((s) =>
      s.purpose === 'inline' ? needs.inline : needs.test,
    )
    const request = moduleRequest(book, path, module, part, slots)
    const additions = await makeExercises(book, request, module, part, content, slots)
    checkSession()
    updates.push(() => {
      request.guard()
      publishPractice(book, part.id, slots, additions)
    })
  }
  if (!updates.length) return
  const db = database()
  db.exec('BEGIN IMMEDIATE')
  try {
    checkSession()
    for (const publish of updates) publish()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Explicit, one-objective requests only. Keep the retired item and all old
 * indexes in the stored content so undo and answer history stay intact. */
export async function replaceQuestion(book: string, moduleId: string, objectiveId: string, reserve: boolean) {
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === moduleId)
  const part = module?.parts.find((p) => p.objectives.some((o) => o.id === objectiveId))
  const objective = part?.objectives.find((o) => o.id === objectiveId)
  const contents = readContents(book)
  if (!module || !part || !objective || !contents[part.id]) throw Error('Parte non disponibile.')
  const content = contents[part.id]
  const course = courseOf(book)
  const status = statusFor(course, objective.id, localDay())
  const lang = content.generation?.lang ?? module.generation?.lang ?? path.lang
  const slot = reserve
    ? plannedSlot(
        course,
        objective,
        lang,
        'reserve',
        'choice',
        60,
        !status.attempted || status.nextSkill === 'apply',
      )
    : replacementSlot(course, objective, lang)
  if (
    reserve
      ? content.exercises.some(
          (e) =>
            e.objectiveId === objective.id &&
            e.purpose === 'reserve' &&
            e.skill === slot.skill &&
            compatible(course, e) &&
            !course.attempts.some((a) => a.exerciseId === e.id),
        )
      : !missingObjectives(course, part, scopedContents(course, contents)).some((o) => o.id === objectiveId)
  )
    return
  const request = moduleRequest(book, path, module, part, [slot])
  const [exercise] = await makeExercises(book, request, module, part, content, [slot])
  request.guard()
  if (!exercise) throw Error('Nessuna nuova variante disponibile. Riprova.')
  appendQuestion(book, part.id, exercise, slot)
}

/** Re-read at the point of insertion. A queued replacement and a question
 * approved from a passage can finish in either order. Never overwrite the
 * other's new item with a stale copy of the part. */
function checkAdditions(book: string, partId: string, exercises: Exercise[]) {
  const path = readPath(book)
  const part = path.modules.flatMap((m) => m.parts).find((p) => p.id === partId)
  const course = courseOf(book)
  const content = readContents(book)[partId]
  const { label, refs } = citations(course)
  if (!path.consent || !content || !part) throw Error('Parte non disponibile.')
  for (const exercise of exercises) {
    const objective = part.objectives.find((o) => o.id === exercise.objectiveId)
    if (
      !objective ||
      !exercise.refs.length ||
      exercise.refs.some(
        (r) => !refs([label(r)]).length || !objective.refs.some((o) => label(o) === label(r)),
      ) ||
      !unchangedScope(course, exercise) ||
      !compatible(course, exercise)
    )
      throw Error('Fonte o profondità modificata. Verifica di nuovo la domanda.')
    if (duplicate(exercise, content.exercises)) throw Error('Questa domanda è già disponibile.')
  }
  return content
}

function appendQuestion(book: string, partId: string, exercise: Exercise, slot?: Slot) {
  const content = checkAdditions(book, partId, [exercise])
  savePart(book, partId, {
    ...content,
    lesson: slot ? { ...content.lesson, practice: [...content.lesson.practice, slot] } : content.lesson,
    exercises: [...content.exercises, exercise],
  })
}

/** Only server-owned proposals can reach appendReserve. A preview is already
 * an exposure for the delayed-retention metric, even before an answer. */
export function offerReserve(
  book: string,
  partId: string,
  objectiveId: string,
  body: unknown,
  ref: Ref,
): Exercise {
  const path = readPath(book)
  const part = path.modules.flatMap((m) => m.parts).find((p) => p.id === partId)
  const objective = part?.objectives.find((o) => o.id === objectiveId)
  if (!objective) throw Error('Obiettivo non trovato.')
  const course = courseOf(book)
  const content = readContents(book)[partId]
  const lang = content?.generation?.lang ?? path.lang
  const proposed = reserveBody.parse(body)
  const slot = plannedSlot(course, objective, lang, 'reserve', 'choice', 60, true)
  if (
    proposed.lang !== lang ||
    proposed.skill !== slot.skill ||
    (slot.depth === 'advanced' && !proposed.context)
  )
    throw Error('La domanda non rispetta la lingua o la competenza richiesta.')
  const exercise: Exercise = {
    ...slot,
    ...proposed,
    previewed: true,
    refs: [ref],
    options: shuffleOptions(proposed.options),
    followUps: proposed.followUps.map((q) => ({ ...q, options: shuffleOptions(q.options) })),
  }
  checkAdditions(book, partId, [exercise])
  return exercise
}

export function appendReserve(book: string, partId: string, exercise: Exercise) {
  if (exercise.purpose !== 'reserve' || !exercise.previewed) throw Error('Domanda non approvabile.')
  appendQuestion(book, partId, exercise)
}

function exercisePages(book: string, exercise: Exercise) {
  const course = courseOf(book)
  return exercise.refs.flatMap((ref) => {
    const page = teachingPage(course, ref)?.page
    return page ? [pageText(page).slice(0, 3000)] : []
  })
}

/** Re-read both the approved scope and consent on the server. Nothing in
 * the submitted draft can change the rubric or opt a question back in. */
function exerciseScope(book: string, exercise: Exercise) {
  const course = courseOf(book)
  if (!readPath(book).consent || !compatible(course, exercise))
    throw Error('Questa domanda non è più attiva. Ricarica la lezione.')
  return {
    ...effectiveScope(course, exercise.objectiveId),
    linked: exercise.linkedObjectiveId ? effectiveScope(course, exercise.linkedObjectiveId) : undefined,
  }
}

/** Capture permission and scope once. Reset keeps AI preferences, so the
 * original exercise must also still belong to a published part. */
function exerciseRequest(book: string, exercise: Exercise) {
  const path = readPath(book)
  const scope = exerciseScope(book, exercise)
  const guard = () => {
    if (!path.consent || path.consent !== readPath(book).consent)
      throw Error('Autorizzazione cambiata. Riprova.')
    const saved = database()
      .prepare(
        `SELECT item.value AS body
      FROM contents AS c, json_each(c.data, '$.exercises') AS item
      WHERE c.book = ? AND json_extract(c.data, '$.pending') IS NOT 1
        AND json_extract(item.value, '$.id') = ? LIMIT 1`,
      )
      .get(book, exercise.id)
    if (!saved || JSON.stringify(JSON.parse(saved.body as string)) !== JSON.stringify(exercise))
      throw Error('La lezione non è più disponibile.')
    if (JSON.stringify(exerciseScope(book, exercise)) !== JSON.stringify(scope))
      throw Error('La profondità è cambiata. Verifica di nuovo la risposta.')
  }
  return { path, scope, guard }
}

export async function clarifyAnswer(book: string, saved: Exercise, input: FollowUp, signal?: AbortSignal) {
  const { path, scope, guard } = exerciseRequest(book, saved)
  const exercise = saved.purpose === 'reserve' && notebookOf(book).place?.quick ? quickView(saved) : saved
  const english = input.review?.lang === 'en' && 'questionEn' in exercise
  // The student can see the correction before opening a full written solution.
  const corrected = input.result === 'incorrect' || input.result === 'partial'
  const visibleChoice =
    exercise.type === 'choiceJustify'
      ? exercise.options.find((option) => option.correct)
      : exercise.type === 'truefalse'
        ? exercise.answer
        : undefined
  return ask(
    clarification,
    'teach',
    path,
    clarificationPrompt('it'),
    {
      ...input,
      scope,
      exercise: {
        question: english ? exercise.questionEn : exercise.question,
        context: english ? exercise.contextEn || exercise.context : exercise.context,
        hint: exercise.hint,
        text: exercise.type === 'cloze' ? exercise.text : undefined,
        options: 'options' in exercise ? exercise.options.map((o) => o.text) : undefined,
        followUps:
          exercise.type === 'choice'
            ? exercise.followUps?.map((q) => ({
                question: q.question,
                options: q.options.map((o) => o.text),
                solution: input.revealed ? q.options : undefined,
              }))
            : undefined,
        explanation: input.revealed || corrected ? exercise.explanation : undefined,
        visibleChoice: corrected && !input.revealed ? visibleChoice : undefined,
        solution: input.revealed ? solutionFor(exercise, english) : undefined,
      },
      pages: exercisePages(book, exercise),
    },
    { signal, guard },
  )
}

function solutionFor(exercise: Exercise, english: boolean) {
  switch (exercise.type) {
    case 'choice':
      return exercise.options
    case 'choiceJustify':
      return { options: exercise.options, reason: exercise.model }
    case 'match':
      return exercise.pairs
    case 'order':
      return exercise.steps
    case 'cloze':
      return exercise.gaps.map((gap) => gap.answer)
    default:
      return english ? exercise.modelEn : exercise.model
  }
}

export async function gradeReasoned(
  book: string,
  exercise: ReasonedExercise,
  answer: string,
  lang: Lang,
  truth?: boolean,
  signal?: AbortSignal,
  selected?: number,
) {
  const { path, scope, guard } = exerciseRequest(book, exercise)
  const english = lang === 'en' && !!exercise.questionEn
  const option =
    exercise.type === 'choiceJustify' && selected !== undefined && Number.isInteger(selected)
      ? exercise.options[selected]
      : undefined
  if (exercise.type === 'choiceJustify' && !option) throw Error('Seleziona una delle opzioni proposte.')
  const completeGrade = gradeOutput
    .omit({ english: true })
    .refine(
      (result) =>
        !result.gradable ||
        (result.criteria.length === exercise.criteria.length &&
          exercise.criteria.every((_, index) => result.criteria.some((c) => c.id === 'C' + (index + 1)))),
      'Assess each supplied criterion exactly once.',
    )
  const grade = await ask(
    completeGrade,
    'grade',
    path,
    gradePrompt,
    {
      scope,
      answerLanguage: lang,
      selectedOption: option?.text,
      question: english ? exercise.questionEn : exercise.question,
      context: english ? exercise.contextEn || exercise.context : exercise.context,
      ...(exercise.type === 'truefalse'
        ? { correctJudgement: exercise.answer, studentJudgement: truth }
        : {}),
      criteria: exercise.criteria.map((text, i) => ({ id: 'C' + (i + 1), text })),
      modelAnswer: english ? exercise.modelEn || exercise.model : exercise.model,
      pages: exercisePages(book, exercise),
      studentAnswer: answer,
    },
    { signal, guard },
  )
  return grade
}

/** The language reviewer gets exactly one frozen text, without any course
 * pages, prior answers, grading rubric, selected option or model solution. */
export async function correctEnglish(
  book: string,
  exercise: ReasonedExercise,
  answer: string,
  signal?: AbortSignal,
) {
  const { path, guard } = exerciseRequest(book, exercise)
  const proposal = await ask(
    englishOutput.omit({ improved: true }),
    'english',
    path,
    englishPrompt,
    { studentAnswer: answer },
    { signal, guard },
  )
  return applyEnglishCorrections(answer, proposal)
}

// Jobs live in this process. If it restarts, finished parts are already saved
// and the student can ask again for the missing ones.
interface Task {
  job: Job
  work: (progress: (label: string) => void) => Promise<void>
  finish: () => void
}
const globalJobs = globalThis as typeof globalThis & {
  folioTasks?: Map<string, Task[]>
  folioErrors?: Map<string, JobError[]>
}
const tasks: Map<string, Task[]> = (globalJobs.folioTasks ??= new Map())
const errors: Map<string, JobError[]> = (globalJobs.folioErrors ??= new Map())
const tasksOf = (book: string) => tasks.get(book) ?? []
export const jobsOf = (book: string) => ({
  jobs: tasksOf(book).map((t) => t.job),
  jobErrors: errors.get(book) ?? [],
})

const usageLimit = 'subscription_sharing_usage_limit_exceeded'
export function explain(error: unknown) {
  if (error instanceof InferError) {
    if (error.code === usageLimit)
      return 'Hai raggiunto il limite di utilizzo del piano ChatGPT. Controlla ChatGPT → Impostazioni → Utilizzo e riprova più tardi.'
    return (
      'ChatGPT non ha completato la richiesta' +
      (error.status ? ' (' + error.status + ')' : '') +
      '. Riprova.'
    )
  }
  if (error instanceof Error && error.name === 'TimeoutError')
    return 'ChatGPT ha impiegato troppo tempo. Riprova.'
  return error instanceof Error ? error.message : 'Qualcosa è andato storto. Riprova.'
}

/** Modules of one course written at the same time. Each one sends two requests at once. */
const parallelModules = 2

/**
 * Modules do not depend on each other, so several can be written together and
 * the rest wait in line. The outline runs alone because it replaces them.
 */
export function startJob(book: string, job: Omit<Job, 'started' | 'queued'>, work: Task['work']) {
  const current = tasksOf(book)
  if (job.kind === 'skeleton' ? current.length : current.some((t) => t.job.kind === 'skeleton'))
    throw Error('Una generazione è già in corso per questo corso.')
  if (current.some((t) => t.job.module === job.module)) throw Error('Questo modulo è già in preparazione.')
  // A new outline makes every earlier error pointless.
  const old = errors.get(book) ?? []
  errors.set(book, job.kind === 'skeleton' ? [] : old.filter((e) => e.module && e.module !== job.module))
  return new Promise<void>((finish) => {
    tasks.set(book, [...current, { job: { ...job, started: Date.now(), queued: true }, work, finish }])
    startNext(book)
  })
}
function startNext(book: string) {
  const current = tasksOf(book)
  const free = parallelModules - current.filter((t) => !t.job.queued).length
  for (const task of current.filter((t) => t.job.queued).slice(0, Math.max(0, free))) void run(book, task)
}
async function run(book: string, task: Task) {
  const { job } = task
  job.queued = false
  try {
    await task.work((label) => (job.label = label))
  } catch (error) {
    const failed = [job]
    // Modules still in line would only meet the same limit.
    if (error instanceof InferError && error.code === usageLimit) {
      failed.push(...jobsOf(book).jobs.filter((j) => j.queued))
      dropQueued(book)
    }
    const message = explain(error)
    errors.set(book, [...jobsOf(book).jobErrors, ...failed.map(({ module }) => ({ module, message }))])
  }
  remove(book, [task])
  startNext(book)
}
function remove(book: string, gone: Task[]) {
  const left = tasksOf(book).filter((t) => !gone.includes(t))
  if (left.length) tasks.set(book, left)
  else tasks.delete(book)
  for (const task of gone) task.finish()
}
/** Take waiting modules out of the line. Those already being written go on. */
export function dropQueued(book: string, modules?: string[]) {
  const waiting = tasksOf(book).filter((t) => t.job.queued)
  remove(
    book,
    waiting.filter((t) => !modules || modules.includes(t.job.module!)),
  )
}
