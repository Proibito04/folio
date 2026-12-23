// Stands in for the ChatGPT endpoints, so path tests never use a real account.
// Loaded with NODE_OPTIONS=--import by the browser tests, imported by the rest.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const seen = []
export const rules = {
  rejectImages: false,
  breakFirst: '',
  dropExercise: '',
  failExercisesFor: '',
  limitFor: '',
}

const slot = (objective, type, difficulty, focus) => ({
  objective,
  skill: difficulty === 3 ? 'apply' : 'explain',
  difficulty,
  type,
  focus,
  pages: ['S1:2'],
})
const outputs = {
  skeleton: (input) => {
    const pages = input.sources.flatMap((s) => s.pages.map((p) => p.id))
    // A course with this name gets three small modules, to generate them together.
    if (input.course.startsWith('Parallel'))
      return {
        exam: '',
        skipped: [],
        modules: ['Uno', 'Due', 'Tre'].map((title, i) => ({
          title: 'Modulo ' + title,
          goal: 'Capire ' + title,
          parts: [
            {
              title: 'Parte ' + title,
              objectives: [
                { title: 'Tema ' + title, description: 'Spiegare', apply: false, pages: [pages[i]] },
              ],
            },
          ],
        })),
      }
    const objective = (title, page) => ({
      title,
      description: 'Spiegare ' + title,
      apply: true,
      pages: [page, 'S9:99'],
    })
    return {
      exam: 'Written exam with open and closed questions.',
      modules: [
        {
          title: input.existing.length ? 'Zero Trust' : 'Principi di sicurezza',
          goal: 'Capire i principi di base.',
          parts: input.existing.length
            ? [{ title: 'Zero Trust in pratica', objectives: [objective('Zero Trust', pages[0])] }]
            : [
                { title: 'Limitare i privilegi', objectives: [objective('Least privilege', pages[1])] },
                { title: 'Difendere a strati', objectives: [objective('Defense in depth', pages[2])] },
              ],
        },
        // Cites only pages that do not exist, so it must be discarded.
        { title: 'Inventato', goal: 'x', parts: [{ title: 'x', objectives: [objective('x', 'S7:1')] }] },
      ],
      skipped: input.existing.length ? [] : [{ pages: [pages[0]], reason: 'Copyright' }],
    }
  },
  lesson: () => ({
    blocks: [
      {
        type: 'text',
        title: 'Perché serve',
        text: 'Ogni **privilege** in più è un rischio.\n\n- meno accessi\n- meno danni',
      },
      { type: 'definition', term: 'Least privilege', text: 'Solo i permessi necessari.' },
      { type: 'check', slot: slot('O1', 'choice', 1, 'Riconoscere il principio') },
      { type: 'example', title: 'Un esempio', text: 'Un account di backup in sola lettura.', beyond: true },
      {
        type: 'flow',
        title: 'Dal compito al permesso',
        nodes: [
          { id: 'a', label: 'Compito da svolgere' },
          { id: 'b', label: 'Permesso minimo' },
          { id: 'c', label: 'Revoca a fine lavoro' },
          { id: 'd', label: 'Controllo periodico' },
        ],
        edges: [
          { from: 'a', to: 'b', label: 'richiede' },
          { from: 'b', to: 'c' },
          { from: 'b', to: 'd' },
          { from: 'c', to: 'a', label: 'nuovo compito' },
        ],
      },
      {
        type: 'sequence',
        title: 'Richiesta di accesso',
        actors: [
          { id: 'u', label: 'Utente' },
          { id: 's', label: 'Access control' },
        ],
        messages: [
          { from: 'u', to: 's', text: 'Chiede il report' },
          { from: 's', to: 'u', text: 'Concede la sola lettura' },
        ],
      },
      {
        type: 'table',
        title: 'Confronto',
        columns: ['Principio', 'Idea'],
        rows: [['Least privilege', 'Il minimo']],
      },
    ],
    summary: ['Dai solo i permessi necessari.', 'Revocali quando non servono più.'],
    practice: [
      slot('O1', 'case', 3, 'Applicare il principio a un caso'),
      slot('O1', 'cloze', 1, 'Ricordare il termine'),
      slot('O1', 'match', 1, 'Collegare i termini'),
      slot('O1', 'order', 2, 'Ordinare i passaggi'),
    ],
  }),
  exercises: (input) => ({
    exercises: input.slots
      .filter((s) => s.type !== rules.dropExercise)
      .map((s) => ({
        slot: s.slot,
        type: s.type,
        hint: 'Pensa al minimo.',
        explanation: 'Bastano i permessi necessari.',
        ...bodies[s.type],
      })),
  }),
  selection: (input, body) => ({
    reply: 'Risposta al testo selezionato · ' + body.model + ' · ' + input.quote.slice(0, 300),
  }),
  clarify: (input) => ({
    reply: input.exercise.example
      ? 'Only that report is needed for the task.'
      : input.history.length
        ? 'Quando finisce il compito, togli il permesso.'
        : 'Pensa a una chiave che apre solo la porta necessaria.',
  }),
  grade: (input) => {
    const good = /minimum|minimo|sola lettura|read-only/i.test(input.studentAnswer)
    const time = /time|tempo|giornata|day/i.test(input.studentAnswer)
    return {
      gradable: true,
      criteria: [
        {
          id: 'C1',
          met: good ? 'yes' : 'no',
          note: good ? 'Hai limitato i permessi.' : 'Quali permessi servono davvero?',
        },
        {
          id: 'C2',
          met: time ? 'yes' : 'no',
          note: time ? 'Hai indicato la durata.' : 'Per quanto tempo servono?',
        },
      ],
      feedback: time && good ? 'Risposta completa.' : 'Buon inizio, ma manca un aspetto.',
      gap: time && good ? '' : 'Durata limitata dei permessi',
      ...(input.answerLanguage === 'en'
        ? {
            english: {
              clarity: 'understandable',
              corrections: [
                { original: 'must to give', better: 'must give', why: 'Dopo must non si usa to.' },
              ],
              improved: 'She must be given read-only access.',
            },
          }
        : {}),
    }
  },
}
const bodies = {
  choice: {
    question: 'Quale scelta segue il least privilege?',
    options: [
      { text: 'Sola lettura sul report', correct: true, why: 'È il minimo necessario.' },
      { text: 'Accesso amministratore', correct: false, why: 'Concedi più di quanto serve.' },
      { text: 'Accesso a tutti i report', correct: false, why: 'Gli altri report non servono.' },
    ],
  },
  cloze: {
    question: 'Completa la frase.',
    text: 'Dare solo i permessi necessari si chiama least ___.',
    gaps: [{ answer: 'privilege', accept: ['privilegio'] }],
  },
  match: {
    question: 'Abbina.',
    pairs: [
      { left: 'Least privilege', right: 'Permessi minimi' },
      { left: 'Defense in depth', right: 'Più strati' },
      { left: 'Fail secure', right: 'Blocco in caso di guasto' },
    ],
  },
  order: {
    question: 'Metti in ordine.',
    steps: ['Definisci il compito', 'Concedi il permesso', 'Revoca il permesso'],
  },
  case: {
    question: 'Quali permessi dai a Marta?',
    questionEn: 'Which permissions do you give Marta?',
    context: 'Marta deve leggere un report oggi.',
    contextEn: 'Marta has to read one report today.',
    criteria: ['Concede la sola lettura', 'Limita la durata'],
    model: 'Darei la sola lettura fino a fine giornata.',
    modelEn: 'I would give read-only access until the end of the day.',
  },
}

export async function reply(body) {
  const message = body.input[0].content
  const images = Array.isArray(message) ? message.filter((c) => c.type === 'input_image').length : 0
  const text = Array.isArray(message) ? message[0].text : message
  // Stable across wording and duration changes. Never accidentally grade an unknown operation.
  const kind = /\[folio:([a-z]+)\]/.exec(body.instructions)?.[1]
  if (!kind || !Object.hasOwn(outputs, kind)) throw Error('Expected a known Folio operation marker')
  const repair = text.includes('Your previous reply was rejected')
  const input = JSON.parse(text.split('\n\nYour previous reply')[0])
  seen.push({ kind, model: body.model, effort: body.reasoning?.effort, images, input, repair })
  if (kind === 'lesson' && input.course.startsWith('Parallel')) await new Promise((r) => setTimeout(r, 6000))
  if (kind === 'lesson' && rules.limitFor && input.objectives.some((o) => o.title === rules.limitFor))
    return Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { status: 429 })
  if (images && rules.rejectImages)
    return Response.json({ error: { code: 'subscription_sharing_unsupported_capability' } }, { status: 400 })
  if (
    kind === 'exercises' &&
    rules.failExercisesFor &&
    input.slots.some((s) => s.objective === rules.failExercisesFor)
  )
    return new Response('', { status: 500 })
  const output =
    rules.breakFirst === kind && !repair ? '{"blocks":[' : JSON.stringify(outputs[kind](input, body))
  const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n'
  return new Response(
    event({ type: 'response.output_text.delta', delta: output }) + event({ type: 'response.completed' }),
  )
}

export function connect(directory) {
  const file = join(directory, 'connections.json')
  if (existsSync(file)) return
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const token = { access_token: 'test', scope: 'chatgpt.tokens.use.direct', expires_in: 86400 }
  const account = { client: 'test', email: 'learner@example.invalid', token, expires: Date.now() + 86400000 }
  writeFileSync(file, JSON.stringify({ host: 'urn:test', accounts: [account], active: 0 }), { mode: 0o600 })
}

const levels = (...efforts) => efforts.map((effort) => ({ effort, description: '' }))
const realFetch = globalThis.fetch
export function install() {
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('api.openai.com/v1/models'))
      return Response.json({
        models: [
          {
            slug: 'big',
            display_name: 'Big',
            visibility: 'list',
            // The API rejects "ultra", even though the real catalogue lists it.
            supported_reasoning_levels: levels('low', 'medium', 'high', 'max', 'ultra'),
          },
          {
            slug: 'small',
            display_name: 'Small',
            visibility: 'list',
            supported_reasoning_levels: levels('low', 'medium'),
          },
        ],
      })
    if (url.endsWith('api.openai.com/v1/responses')) return reply(JSON.parse(init.body))
    if (url.includes('openai.com')) throw Error('Unexpected request to ' + url)
    return realFetch(input, init)
  }
}
if (process.env.FOLIO_FAKE_OPENAI) {
  connect(process.env.FOLIO_DATA)
  install()
}
