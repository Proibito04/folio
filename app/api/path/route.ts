import { after } from 'next/server'
import { z } from 'zod'
import { listModels } from '../../../lib/auth'
import { fail, local } from '../../../lib/local'
import {
  addPracticeTests,
  captureGeneration,
  clarifyAnswer,
  correctEnglish,
  courseOf,
  dropContents,
  dropQueued,
  editPath,
  explain,
  gradeReasoned,
  jobsOf,
  makeModule,
  makeSkeleton,
  readContents,
  readPath,
  readyParts,
  repairPractice,
  replaceQuestion,
  savedImages,
  startJob,
} from '../../../lib/generate'
import { effortLevels, isReasoned, type Role } from '../../../lib/path'
import { followUp } from '../../../lib/path-schema'
import { outlineKey } from '../../../lib/lectures'
import { interpretPriorities } from '../../../lib/priority-ai'

const book = z.string().min(1).max(100)
const id = z.string().min(1).max(100)
const model = z.string().trim().min(1).max(100).nullish()
const effort = z.enum(effortLevels).nullish()
function updateRoles<T>(saved: Partial<Record<Role, T>>, changes?: Partial<Record<Role, T | null>>) {
  const next = { ...saved }
  if (changes)
    for (const role of Object.keys(changes) as Role[]) {
      const value = changes[role]
      if (value == null) delete next[role]
      else next[role] = value
    }
  return next
}
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('consent'), book, value: z.boolean() }),
  z.object({
    action: z.literal('settings'),
    book,
    lang: z.enum(['it', 'en']).optional(),
    answerLang: z.enum(['it', 'en']).optional(),
    models: z
      .object({ teach: model, exercises: model, grade: model, english: model, selection: model })
      .optional(),
    efforts: z
      .object({ teach: effort, exercises: effort, grade: effort, english: effort, selection: effort })
      .optional(),
  }),
  z.object({ action: z.literal('models') }),
  z.object({
    action: z.literal('priorities'),
    book,
    text: z.string().trim().min(1).max(30000),
    sourceId: id.optional(),
  }),
  z.object({ action: z.literal('skeleton'), book, extend: z.boolean(), recover: z.boolean().optional() }),
  z.object({
    action: z.literal('edit'),
    book,
    before: z.string().min(1),
    modules: z
      .array(
        z.object({
          id,
          title: z.string().trim().min(1).max(140),
          lecture: z.string().trim().min(1).max(140).optional(),
        }),
      )
      .min(1),
  }),
  z
    .object({
      action: z.literal('generate'),
      book,
      module: id,
      lang: z.enum(['it', 'en']).optional(),
      replace: id.optional(),
      replenish: id.optional(),
      addTests: z.literal(true).optional(),
    })
    .refine((body) => [body.replace, body.replenish, body.addTests].filter(Boolean).length <= 1),
  z.object({ action: z.literal('dequeue'), book, module: id }),
  z.object({ action: z.literal('repair'), book, modules: z.array(id).min(1) }),
  z.object({ action: z.literal('clarify'), book, exercise: id, input: followUp }),
  z.object({
    action: z.literal('english'),
    book,
    exercise: id,
    attemptId: id,
    answer: z.string().trim().min(1).max(8000),
    lang: z.literal('en'),
  }),
  z.object({
    action: z.literal('grade'),
    attemptId: id.optional(),
    book,
    exercise: id,
    answer: z.string().trim().min(1).max(8000),
    lang: z.enum(['it', 'en']),
    truth: z.boolean().optional(),
    selected: z.number().int().nonnegative().optional(),
  }),
])

const reply = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } })
function snapshot(book: string, light = false) {
  if (light) {
    const { jobs, jobErrors } = jobsOf(book)
    return {
      jobs: jobs.map(({ generation, ...job }) => ({
        ...job,
        generation: generation && {
          version: generation.version,
          lang: generation.lang,
          parts: generation.parts,
        },
      })),
      jobErrors,
      ready: readyParts(book),
    }
  }
  const contents = readContents(book)
  return {
    path: readPath(book),
    ...jobsOf(book),
    ready: Object.keys(contents),
    contents,
    images: savedImages(courseOf(book)),
  }
}

export function GET(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const params = new URL(req.url).searchParams
  try {
    return reply(snapshot(params.get('book') || '', params.has('light')))
  } catch (error) {
    return fail(explain(error), 404)
  }
}

export async function POST(req: Request) {
  if (!local(req)) return fail('Only local requests are allowed.', 403)
  const parsed = action.safeParse(await req.json().catch(() => undefined))
  if (!parsed.success) return fail('Richiesta non valida.')
  const body = parsed.data
  try {
    if (body.action === 'models') return reply(await listModels())
    if (body.action === 'dequeue') dropQueued(body.book, [body.module])
    if (body.action === 'consent') {
      if (!body.value) dropQueued(body.book)
      editPath(body.book, (p) => ({ ...p, consent: body.value ? new Date().toISOString() : undefined }))
    }
    if (body.action === 'settings')
      editPath(body.book, (p) => ({
        ...p,
        lang: body.lang ?? p.lang,
        answerLang: body.answerLang ?? p.answerLang,
        models: updateRoles(p.models, body.models),
        efforts: updateRoles(p.efforts, body.efforts),
      }))
    if (body.action === 'edit') {
      const path = readPath(body.book)
      if (body.before !== outlineKey(path))
        return fail('Il percorso è cambiato in un’altra scheda. Ricarica prima di modificare.', 409)
      const ids = new Set(body.modules.map((m) => m.id))
      if (ids.size !== body.modules.length || path.modules.filter((m) => ids.has(m.id)).length !== ids.size)
        return fail('Elenco di moduli non valido.')
      const removed = path.modules.filter((m) => !body.modules.some((k) => k.id === m.id))
      const { jobs } = jobsOf(body.book)
      if (jobs.some((j) => j.kind === 'skeleton')) return fail('Aspetta la fine della generazione.', 409)
      dropQueued(
        body.book,
        removed.map((m) => m.id),
      )
      dropContents(removed.flatMap((m) => m.parts.map((p) => p.id)))
      editPath(body.book, (p) => ({
        ...p,
        modules: body.modules.flatMap(({ id, title, lecture }) => {
          const found = p.modules.find((m) => m.id === id)
          return found ? [{ ...found, title, lecture: lecture ?? found.lecture }] : []
        }),
      }))
    }
    // Everything below sends course content to the model.
    if (
      ['skeleton', 'generate', 'repair', 'grade', 'clarify', 'english', 'priorities'].includes(body.action)
    ) {
      if (!readPath(body.book).consent)
        return fail('Prima autorizza l’invio dei materiali di questo corso.', 403)
    }
    if (body.action === 'priorities')
      return reply(await interpretPriorities(body.book, body.text, body.sourceId, req.signal))
    if (body.action === 'grade' || body.action === 'clarify' || body.action === 'english') {
      const exercise = Object.values(readContents(body.book))
        .flatMap((c) => c.exercises)
        .find((e) => e.id === body.exercise)
      if (!exercise) return fail('Esercizio non trovato. Ricarica la pagina.', 404)
      if (body.action === 'clarify')
        return reply(await clarifyAnswer(body.book, exercise, body.input, req.signal))
      if (!isReasoned(exercise)) return fail('Esercizio non trovato. Ricarica la pagina.', 404)
      if (body.action === 'english')
        return reply({
          attemptId: body.attemptId,
          english: await correctEnglish(body.book, exercise, body.answer, req.signal),
        })
      const grade = await gradeReasoned(
        body.book,
        exercise,
        body.answer,
        body.lang,
        body.truth,
        req.signal,
        body.selected,
      )
      return reply({ ...grade, attemptId: body.attemptId })
    }
    if (body.action === 'repair') {
      const { book } = body
      const modules = new Set(body.modules)
      const path = readPath(book)
      if (path.modules.filter((m) => modules.has(m.id)).length !== modules.size)
        return fail('Elenco di moduli non valido.')
      if (jobsOf(book).jobs.some((j) => j.kind === 'skeleton' || (j.module && modules.has(j.module))))
        return fail('Una generazione è già in corso per questi moduli.', 409)
      for (const id of modules) {
        const done = startJob(book, { kind: 'module', module: id, label: 'Aggiorno le verifiche' }, () =>
          repairPractice(book, id),
        )
        after(() => done)
      }
    }
    if (body.action === 'skeleton' || body.action === 'generate') {
      const { book } = body
      courseOf(book)
      if (
        body.action === 'generate' &&
        jobsOf(book).jobs.some((j) => j.kind === 'skeleton' || j.module === body.module)
      )
        return fail('Questo modulo è già in preparazione.', 409)
      const generation =
        body.action === 'generate' && !(body.replace || body.replenish || body.addTests)
          ? captureGeneration(book, body.module, body.lang)
          : undefined
      const done =
        body.action === 'skeleton'
          ? startJob(book, { kind: 'skeleton', label: 'Leggo le slide e preparo i moduli' }, () =>
              makeSkeleton(book, body.extend, body.recover),
            )
          : startJob(
              book,
              {
                kind: 'module',
                module: body.module,
                generation,
                label: body.addTests ? 'Preparo il test' : 'Preparo il modulo',
              },
              (progress) => {
                if (body.addTests) return addPracticeTests(book, body.module)
                if (body.replace || body.replenish)
                  return replaceQuestion(
                    book,
                    body.module,
                    (body.replace ?? body.replenish)!,
                    !!body.replenish,
                  )
                return makeModule(book, body.module, progress, generation)
              },
            )
      after(() => done)
    }
    return reply(snapshot(body.book))
  } catch (error) {
    return fail(explain(error))
  }
}
