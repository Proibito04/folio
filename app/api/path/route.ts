import { after } from 'next/server'
import { z } from 'zod'
import { listModels } from '../../../lib/auth'
import { fail, local } from '../../../lib/local'
import {
  captureGeneration,
  clarifyAnswer,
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
  savedImages,
  startJob,
} from '../../../lib/generate'
import { effortLevels, isReasoned } from '../../../lib/path'
import { followUp } from '../../../lib/path-schema'

const book = z.string().min(1).max(100)
const id = z.string().min(1).max(100)
const model = z.string().max(100).optional()
const effort = z.enum(effortLevels).optional()
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('consent'), book, value: z.boolean() }),
  z.object({
    action: z.literal('settings'),
    book,
    lang: z.enum(['it', 'en']).optional(),
    models: z.object({ teach: model, exercises: model, grade: model }).optional(),
    efforts: z.object({ teach: effort, exercises: effort, grade: effort }).optional(),
  }),
  z.object({ action: z.literal('models') }),
  z.object({ action: z.literal('skeleton'), book, extend: z.boolean() }),
  z.object({
    action: z.literal('edit'),
    book,
    modules: z.array(z.object({ id, title: z.string().trim().min(1).max(140) })).min(1),
  }),
  z.object({ action: z.literal('generate'), book, module: id, lang: z.enum(['it', 'en']).optional() }),
  z.object({ action: z.literal('dequeue'), book, module: id }),
  z.object({ action: z.literal('clarify'), book, exercise: id, input: followUp }),
  z.object({
    action: z.literal('grade'),
    book,
    exercise: id,
    answer: z.string().trim().min(1).max(8000),
    lang: z.enum(['it', 'en']),
    truth: z.boolean().optional(),
  }),
])

const reply = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } })
function snapshot(book: string, light = false) {
  const contents = readContents(book)
  return {
    path: readPath(book),
    ...jobsOf(book),
    ready: Object.keys(contents),
    ...(light ? {} : { contents, images: savedImages(courseOf(book)) }),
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
        models: body.models ?? p.models,
        efforts: body.efforts ?? p.efforts,
      }))
    if (body.action === 'edit') {
      const path = readPath(body.book)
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
        modules: body.modules.flatMap(({ id, title }) => {
          const found = p.modules.find((m) => m.id === id)
          return found ? [{ ...found, title }] : []
        }),
      }))
    }
    // Everything below sends course content to the model.
    if (['skeleton', 'generate', 'grade', 'clarify'].includes(body.action)) {
      if (!readPath(body.book).consent)
        return fail('Prima autorizza l’invio dei materiali di questo corso.', 403)
    }
    if (body.action === 'grade' || body.action === 'clarify') {
      const exercise = Object.values(readContents(body.book))
        .flatMap((c) => c.exercises)
        .find((e) => e.id === body.exercise)
      if (!exercise) return fail('Esercizio non trovato. Ricarica la pagina.', 404)
      if (body.action === 'clarify')
        return reply(await clarifyAnswer(body.book, exercise, body.input, req.signal))
      if (!isReasoned(exercise)) return fail('Esercizio non trovato. Ricarica la pagina.', 404)
      return reply(await gradeReasoned(body.book, exercise, body.answer, body.lang, body.truth, req.signal))
    }
    if (body.action === 'skeleton' || body.action === 'generate') {
      const { book } = body
      courseOf(book)
      const done =
        body.action === 'skeleton'
          ? startJob(book, { kind: 'skeleton', label: 'Leggo le slide e preparo i moduli' }, () =>
              makeSkeleton(book, body.extend),
            )
          : startJob(
              book,
              {
                kind: 'module',
                module: body.module,
                generation: captureGeneration(book, body.module, body.lang),
                label: 'Preparo il modulo',
              },
              (progress) => makeModule(book, body.module, progress),
            )
      after(() => done)
    }
    return reply(snapshot(body.book))
  } catch (error) {
    return fail(explain(error))
  }
}
