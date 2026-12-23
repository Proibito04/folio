import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { infer, InferError } from './auth'
import { database } from './local'
import { shuffleOptions } from './choices'
import { compatible, effectiveScope } from './scope'
import { repairSymbols } from './materials'
import { clarificationPrompt, exercisesPrompt, gradePrompt, lessonPrompt, skeletonPrompt } from './prompts'
import {
  clarification,
  exerciseBody,
  gradeOutput,
  lessonOutput,
  skeletonOutput,
  type Exercise,
  type FollowUp,
  type LessonContent,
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
  PathPart,
  Role,
  StudyPath,
} from './path'
import type { Course, Page, Ref, Source, Workspace } from './types'

const emptyPath: StudyPath = {
  models: {},
  efforts: {},
  lang: 'it',
  exam: '',
  covered: [],
  skipped: [],
  modules: [],
}

export function courseOf(book: string): Course {
  const row = database().prepare('SELECT data FROM state WHERE id=1').get()
  const workspace: Workspace | undefined = row && JSON.parse(row.data as string)
  const found = workspace?.books.find((b) => b.id === book)
  if (!found) throw Error('Corso non trovato. Ricarica la pagina.')
  return repairSymbols(found.course)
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
export function readContents(book: string): Contents {
  const rows = database().prepare('SELECT part,data FROM contents WHERE book=?').all(book)
  return Object.fromEntries(rows.map((r) => [r.part, JSON.parse(r.data as string) as PartContent]))
}
export function dropContents(parts: string[]) {
  const remove = database().prepare('DELETE FROM contents WHERE part=?')
  for (const part of parts) remove.run(part)
}
export function savedImages(course: Course) {
  const ids = new Set(course.sources.map((s) => s.id))
  return database()
    .prepare('SELECT source,page FROM images')
    .all()
    .filter((r) => ids.has(r.source as string))
    .map((r) => r.source + ':' + r.page)
}
export function saveImage(source: string, page: number, data: Uint8Array) {
  database().prepare('INSERT OR REPLACE INTO images VALUES(?,?,?)').run(source, page, data)
}

// A set-aside exam must never reach the model, or it would stop being unseen.
const teaches = (s: Source) => !s.heldOut && ['notes', 'solution', 'syllabus'].includes(s.kind)
const pageText = (p: Page) => [p.text, p.details].filter(Boolean).join('\n').trim()

/** Short page ids keep long identifiers out of the prompt and out of the answers. */
function citations(course: Course) {
  const sources = course.sources.filter(teaches)
  const label = (ref: Ref) => 'S' + (sources.findIndex((s) => s.id === ref.sourceId) + 1) + ':' + ref.page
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

let imagesUnsupported = false
function imagesFor(refs: Ref[], label: (ref: Ref) => string, limit: number) {
  if (imagesUnsupported) return []
  const select = database().prepare('SELECT data FROM images WHERE source=? AND page=?')
  const images: { label: string; url: string }[] = []
  for (const ref of refs) {
    const row = images.length < limit && select.get(ref.sourceId, ref.page)
    if (row)
      images.push({
        label: 'Image of page ' + label(ref),
        url: 'data:image/jpeg;base64,' + Buffer.from(row.data as Uint8Array).toString('base64'),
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
) {
  const effort = path.efforts[role]
  // Deep reasoning on a whole lesson can take longer than the usual seven minutes.
  const timeout = effort && ['high', 'xhigh', 'max'].includes(effort) ? 1200000 : 420000
  for (let attempt = 0; ; attempt++) {
    try {
      const options = { model: path.models[role], effort, images, timeout, signal }
      return (await infer(instructions, input, options)).text
    } catch (error) {
      if (!(error instanceof InferError)) throw error
      const unsupported = error.code === 'subscription_sharing_unsupported_capability'
      if (images.length && (unsupported || error.status === 400)) {
        // Images are not documented for plan access. Continue with the text,
        // emptying the caller's list so it knows that no image was read.
        if (unsupported) imagesUnsupported = true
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
  { images = [], signal }: { images?: Image[]; signal?: AbortSignal } = {},
): Promise<T> {
  const input = JSON.stringify(data)
  const text = await call(role, path, instructions, input, images, signal)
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
  const second = parse(schema, await call(role, path, instructions, repair, images, signal))
  if (second.success) return second.data
  throw Error('Il modello ha restituito un contenuto non valido per due volte. Riprova.')
}

export async function makeSkeleton(book: string, extend: boolean) {
  const course = courseOf(book)
  const path = readPath(book)
  const { sources, label, refs } = citations(course)
  const wanted = sources.filter((s) => !extend || !path.covered.includes(s.id))
  if (!wanted.length) throw Error('Non ci sono nuovi materiali da aggiungere al percorso.')
  const all = wanted.flatMap((s) => s.pages.map((page) => ({ source: s, page })))
  // Planning needs the gist of each page. Lessons receive the whole text later.
  const room = Math.max(200, Math.min(2500, Math.floor(260000 / all.length)))
  const flagged = all
    .filter(({ page }) => page.needsAttention && !page.details?.trim())
    .map(({ source, page }) => ({ sourceId: source.id, page: page.number }))
  const output = await ask(
    skeletonOutput,
    'teach',
    path,
    skeletonPrompt,
    {
      course: course.name,
      examFormat: course.format,
      existing: extend ? path.modules.map((m) => m.title) : [],
      sources: wanted.map((s) => ({
        name: s.name,
        kind: s.kind,
        pages: s.pages.map((p) => ({
          id: label({ sourceId: s.id, page: p.number }),
          text: pageText(p).slice(0, room),
        })),
      })),
    },
    { images: imagesFor(flagged, label, 24) },
  )
  const modules = output.modules.flatMap((m): PathModule[] => {
    const parts = m.parts.flatMap((p): PathPart[] => {
      // An objective without a real page has nothing to be checked against.
      const objectives = p.objectives
        .map((o) => ({
          id: randomUUID(),
          title: o.title,
          description: o.description,
          apply: o.apply,
          refs: refs(o.pages),
        }))
        .filter((o) => o.refs.length)
      return objectives.length ? [{ id: randomUUID(), title: p.title, objectives }] : []
    })
    return parts.length ? [{ id: randomUUID(), title: m.title, goal: m.goal, parts }] : []
  })
  if (!modules.length) throw Error('Il modello non ha collegato i moduli alle pagine. Riprova.')
  const used = new Set(
    modules.flatMap((m) => m.parts.flatMap((p) => p.objectives.flatMap((o) => o.refs.map(label)))),
  )
  const skipped = output.skipped
    .map((s) => ({ reason: s.reason, refs: refs(s.pages).filter((r) => !used.has(label(r))) }))
    .filter((s) => s.refs.length)
  // Pages the model neither used nor explained stay visible to the student.
  const explained = new Set(skipped.flatMap((s) => s.refs.map(label)))
  const forgotten = all
    .map(({ source, page }) => ({ sourceId: source.id, page: page.number }))
    .filter((r) => !used.has(label(r)) && !explained.has(label(r)))
  if (forgotten.length) skipped.push({ reason: 'Non assegnate dal modello, da controllare', refs: forgotten })

  if (!extend) dropContents(path.modules.flatMap((m) => m.parts.map((p) => p.id)))
  editPath(book, (current) => ({
    ...current,
    exam: output.exam || (extend ? current.exam : ''),
    covered: [...(extend ? current.covered : []), ...wanted.map((s) => s.id)],
    skipped: [...(extend ? current.skipped : []), ...skipped],
    modules: [...(extend ? current.modules : []), ...modules],
  }))
}

type SlotOutput = z.infer<typeof lessonOutput>['practice'][number]
async function makeLesson(
  book: string,
  module: PathModule,
  part: PathPart,
): Promise<Pick<PartContent, 'lesson' | 'images'>> {
  const course = courseOf(book)
  const path = readPath(book)
  const { label, refs } = citations(course)
  const pages = partPages(course, part)
  const images = imagesFor(
    pages.map((p) => p.ref),
    label,
    14,
  )
  const output = await ask(
    lessonOutput,
    'teach',
    path,
    lessonPrompt,
    {
      course: course.name,
      exam: path.exam || course.format,
      module: { title: module.title, goal: module.goal },
      part: part.title,
      // Lessons can be written at the same time, so each one is told where the others begin.
      otherParts: path.modules.flatMap((m) =>
        m.parts
          .filter((p) => p.id !== part.id)
          .map((p) => ({ module: m.title, part: p.title, objectives: p.objectives.map((o) => o.title) })),
      ),
      objectives: part.objectives.map((o, i) => ({
        id: 'O' + (i + 1),
        title: o.title,
        description: o.description,
        apply: o.apply,
        pages: o.refs.map(label),
      })),
      pages: pages.map(({ ref, page }) => ({ id: label(ref), text: pageText(page).slice(0, 6000) })),
    },
    { images },
  )
  const slot = (s: SlotOutput, inline = false): Slot => {
    const objective = part.objectives[Number(s.objective.replace(/\D/g, '')) - 1] ?? part.objectives[0]
    const cited = refs(s.pages)
    return {
      id: randomUUID(),
      objectiveId: objective.id,
      purpose: inline ? 'inline' : 'core',
      seconds: inline ? 60 : ['open', 'case', 'truefalse', 'error'].includes(s.type) ? 180 : 90,
      required: !inline,
      skill: s.skill,
      difficulty: s.difficulty,
      type: s.type,
      focus: s.focus,
      refs: cited.length ? cited : objective.refs,
    }
  }
  return {
    images: images.length,
    lesson: {
      summary: output.summary,
      blocks: output.blocks.map((b) =>
        b.type === 'check' ? { type: 'check', slot: slot(b.slot, true) } : b,
      ),
      practice: output.practice.map((s) => slot(s)).sort((a, b) => a.difficulty - b.difficulty),
    },
  }
}

function partPages(course: Course, part: PathPart) {
  const seen = new Set<string>()
  return part.objectives
    .flatMap((o) => o.refs)
    .flatMap((ref) => {
      const source = course.sources.find((s) => s.id === ref.sourceId)
      const page = source && teaches(source) && source.pages.find((p) => p.number === ref.page)
      const key = ref.sourceId + ':' + ref.page
      if (!page || seen.has(key)) return []
      seen.add(key)
      return [{ ref, page }]
    })
}

async function makeExercises(book: string, part: PathPart, lesson: LessonContent): Promise<Exercise[]> {
  const course = courseOf(book)
  const path = readPath(book)
  const { label } = citations(course)
  const checks = lesson.blocks.flatMap((b) => (b.type === 'check' ? [b.slot] : []))
  const slots = [...checks, ...lesson.practice]
  const quick = new Set(checks.map((s) => s.id))
  const past = course.sources
    .filter((s) => !s.heldOut && ['exam', 'practice', 'recalled'].includes(s.kind))
    .flatMap((s) => s.questions.map((q) => q.text.slice(0, 800)))
    .slice(0, 8)
  const made = new Map<string, Exercise>()
  // Check each exercise on its own: one bad item should not discard the rest.
  // A second request covers only the placeholders that are still empty.
  for (let round = 0; round < 2 && made.size < slots.length; round++) {
    const open = slots.filter((s) => !made.has(s.id))
    const request = ask(
      z.object({ exercises: z.array(z.record(z.string(), z.unknown())) }),
      'exercises',
      path,
      exercisesPrompt,
      {
        course: course.name,
        exam: path.exam || course.format,
        pastQuestions: past,
        lesson: lesson.blocks.filter((b) => b.type !== 'check'),
        pages: partPages(course, part).map(({ ref, page }) => ({
          id: label(ref),
          text: pageText(page).slice(0, 3000),
        })),
        slots: open.map((s) => ({
          slot: 'K' + (slots.indexOf(s) + 1),
          type: s.type,
          skill: s.skill,
          difficulty: s.difficulty,
          objective: part.objectives.find((o) => o.id === s.objectiveId)?.title,
          focus: s.focus,
          pages: s.refs.map(label),
        })),
      },
    )
    // Exercises that are already valid are worth keeping if the retry fails.
    const { exercises } = round ? await request.catch(() => ({ exercises: [] })) : await request
    for (const item of exercises) {
      const slot = slots[Number(String(item.slot).replace(/\D/g, '')) - 1]
      const body = exerciseBody.safeParse(item)
      if (!slot || made.has(slot.id) || !body.success) continue
      if (body.data.type === 'choice') body.data.options = shuffleOptions(body.data.options)
      made.set(slot.id, { ...slot, ...body.data, ...(quick.has(slot.id) ? { quick: true } : {}) })
    }
  }
  const practice = lesson.practice.filter((s) => made.has(s.id)).length
  if (practice < Math.ceil(lesson.practice.length / 2))
    throw Error('Il modello non ha completato gli esercizi. Riprova.')
  return slots.flatMap((s) => made.get(s.id) ?? [])
}

/** Freeze module settings at enqueue, even if a job must be retried after restart. */
export function captureGeneration(book: string, id: string, lang?: Lang): Generation {
  const path = readPath(book)
  const module = path.modules.find((m) => m.id === id)
  if (!module) throw Error('Modulo non trovato. Ricarica la pagina.')
  if (module.generation) return module.generation
  const generation: Generation = { version: 2, lang: lang ?? path.lang, parts: module.parts.map((p) => p.id) }
  editPath(book, (current) => ({
    ...current,
    modules: current.modules.map((m) => (m.id === id ? { ...m, generation } : m)),
  }))
  return generation
}

const drafts = new Map<string, Pick<PartContent, 'lesson' | 'images'>>()
export async function makeModule(book: string, id: string, progress: (label: string) => void) {
  captureGeneration(book, id)
  const module = readPath(book).modules.find((m) => m.id === id)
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
  // Parts do not depend on each other. One that fails leaves the other intact.
  const results = await Promise.allSettled(
    missing.map((part) =>
      makePart(book, module, part, (state) => {
        phase.set(part.id, state)
        report()
      }),
    ),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

async function makePart(
  book: string,
  module: PathModule,
  part: PathPart,
  reached: (state: 'exercises' | 'done') => void,
) {
  // Keep a finished lesson if its exercises fail, so a retry does not pay for it twice.
  const written = drafts.get(part.id) ?? (await makeLesson(book, module, part))
  drafts.set(part.id, written)
  const { lesson, images } = written
  reached('exercises')
  const exercises = await makeExercises(book, part, lesson)
  drafts.delete(part.id)
  // The student may have removed this module in the meantime.
  if (!readPath(book).modules.some((m) => m.parts.some((p) => p.id === part.id))) return
  const filled = new Set(exercises.map((e) => e.id))
  const content: PartContent = {
    generation: module.generation,
    lesson: { ...lesson, blocks: lesson.blocks.filter((b) => b.type !== 'check' || filled.has(b.slot.id)) },
    exercises,
    images,
  }
  database()
    .prepare('INSERT OR REPLACE INTO contents VALUES(?,?,?)')
    .run(part.id, book, JSON.stringify(content))
  reached('done')
}

function exercisePages(book: string, exercise: Exercise) {
  const course = courseOf(book)
  return exercise.refs.flatMap((ref) => {
    const source = course.sources.find((s) => s.id === ref.sourceId)
    const page = source && teaches(source) && source.pages.find((p) => p.number === ref.page)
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

export async function clarifyAnswer(book: string, exercise: Exercise, input: FollowUp, signal?: AbortSignal) {
  const english = input.review?.lang === 'en' && 'questionEn' in exercise
  // Keep the solution and the grading key out of a hint before a retry.
  return ask(
    clarification,
    'teach',
    readPath(book),
    clarificationPrompt('it'),
    {
      ...input,
      scope: exerciseScope(book, exercise),
      exercise: {
        question: english ? exercise.questionEn : exercise.question,
        context: english ? exercise.contextEn || exercise.context : exercise.context,
        hint: exercise.hint,
        text: exercise.type === 'cloze' ? exercise.text : undefined,
        options: exercise.type === 'choice' ? exercise.options.map((o) => o.text) : undefined,
        explanation: input.revealed ? exercise.explanation : undefined,
        solution: input.revealed ? solutionFor(exercise, english) : undefined,
      },
      pages: exercisePages(book, exercise),
    },
    { signal },
  )
}

function solutionFor(exercise: Exercise, english: boolean) {
  switch (exercise.type) {
    case 'choice':
      return exercise.options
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
) {
  const scope = exerciseScope(book, exercise)
  const english = lang === 'en'
  const grade = await ask(
    gradeOutput,
    'grade',
    readPath(book),
    gradePrompt,
    {
      scope,
      answerLanguage: lang,
      question: english ? exercise.questionEn : exercise.question,
      context: english ? exercise.contextEn : exercise.context,
      ...(exercise.type === 'truefalse'
        ? { correctJudgement: exercise.answer, studentJudgement: truth }
        : {}),
      criteria: exercise.criteria.map((text, i) => ({ id: 'C' + (i + 1), text })),
      modelAnswer: english ? exercise.modelEn : exercise.model,
      pages: exercisePages(book, exercise),
      studentAnswer: answer,
    },
    { signal },
  )
  if (JSON.stringify(exerciseScope(book, exercise)) !== JSON.stringify(scope))
    throw Error('La profondità è cambiata. Verifica di nuovo la risposta.')
  return english ? grade : { ...grade, english: undefined }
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
