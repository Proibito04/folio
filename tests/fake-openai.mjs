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
  alter: undefined,
}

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
      description:
        input.course.startsWith('Scope') && title === 'Least privilege'
          ? 'Memorizzare i codici ISO'
          : 'Spiegare ' + title,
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
  lesson,
  exercises: (input) => ({
    exercises: input.slots
      .filter((s) => s.type !== rules.dropExercise && s.purpose !== rules.dropExercise)
      .map((s) => generatedItem(input, s)),
  }),
  interrogate: (input) => {
    const lang = input.lang ?? input.language ?? 'it'
    const skill = input.skill ?? 'explain'
    const en = lang === 'en'
    return {
      lang,
      skill,
      type: 'choice',
      details: [],
      knowledge: en
        ? 'Recognise the purpose of limiting access'
        : 'Riconoscere lo scopo dei permessi limitati',
      question: en
        ? 'What should happen to access when the task ends?'
        : 'Che cosa succede ai permessi al termine del compito?',
      context: en ? 'The audit just ended.' : 'La verifica del registro è terminata.',
      hint: en ? 'Consider the duration of the job.' : 'Pensa alla durata del lavoro.',
      explanation: en
        ? 'Access is unnecessary once the task is over.'
        : 'L’accesso non serve più dopo la verifica.',
      options: [
        {
          text: en ? 'Revoke access' : 'Revocare l’accesso',
          correct: true,
          why: en ? 'The task is over.' : 'Il compito è finito.',
        },
        {
          text: en ? 'Extend access' : 'Prolungare l’accesso',
          correct: false,
          why: en ? 'More time is unnecessary.' : 'Altro tempo non serve.',
        },
        {
          text: en ? 'Share access' : 'Condividere l’accesso',
          correct: false,
          why: en ? 'Nobody else needs it.' : 'Altri utenti non ne hanno bisogno.',
        },
      ],
    }
  },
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
  english: () => ({
    clarity: 'understandable',
    corrections: [{ original: 'must to give', better: 'must give', why: 'Dopo must non si usa to.' }],
    improved: 'She must be given read-only access.',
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

const fullLesson = () => ({
  blocks: [
    {
      type: 'text',
      title: 'Perché serve',
      text: 'Ogni **privilege** in più è un rischio.\n\n- meno accessi\n- meno danni',
    },
    { type: 'definition', term: 'Least privilege', text: 'Solo i permessi necessari.' },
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
})
function lesson(input) {
  const full = fullLesson()
  const blocks = input.objectives.flatMap((objective) => {
    const body =
      objective.scope.depth === 'concept'
        ? [full.blocks[0], full.blocks.find((block) => block.type === 'example')]
        : full.blocks
    return body.map((block) => ({ ...block, objective: objective.id, pages: objective.pages }))
  })
  const exam = input.objectives.find((o) => o.scope.depth !== 'concept')
  return {
    blocks,
    summary: full.summary,
    ...(exam
      ? {
          workedExample: {
            objective: exam.id,
            pages: exam.pages,
            title: 'Un altro esempio',
            text: 'Revoca il permesso alla fine del compito.',
          },
        }
      : {}),
  }
}

function generatedItem(input, s) {
  const en = input.language === 'en'
  const other = s.objective === 'Defense in depth'
  const scope =
    input.course.startsWith('Scope') &&
    !other &&
    s.purpose === 'inline' &&
    !s.scope.excluded.includes('codes')
  const variant = s.purpose === 'reserve' && input.avoid.some((q) => q.includes('fattura'))
  const basic = {
    type: s.type,
    slot: s.slot,
    objective: s.objectiveId,
    pages: s.pages,
    lang: input.language,
    knowledge: scope
      ? 'Memorizzare il numero della norma ISO'
      : en
        ? 'Recognise the purpose'
        : 'Riconoscere lo scopo',
    details: scope ? ['codes'] : [],
    hint: en ? 'Think about the task.' : 'Pensa al minimo.',
    explanation: en ? 'Grant only what is needed.' : 'Bastano i permessi necessari.',
    ...(s.skill === 'apply' || s.scope.depth === 'advanced'
      ? { context: en ? 'An auditor needs short access.' : 'Un revisore deve consultare un documento.' }
      : {}),
  }
  const options = (right, wrong, extra) => [
    { text: right, correct: true, why: en ? 'Only the required access.' : 'È il minimo necessario.' },
    { text: wrong, correct: false, why: en ? 'Too many rights.' : 'Concedi più di quanto serve.' },
    { text: extra, correct: false, why: en ? 'The task ends today.' : 'Il permesso deve scadere.' },
  ]
  function choice() {
    if (s.purpose === 'reserve' && s.skill === 'explain' && s.scope.depth !== 'concept')
      return {
        question: en ? 'Why limit authorizations?' : 'Perché limitare le autorizzazioni?',
        options: en
          ? options('Reduce potential damage', 'Speed up downloads', 'Remove audits')
          : options('Ridurre i danni possibili', 'Velocizzare i trasferimenti', 'Eliminare i controlli'),
      }
    if (scope)
      return {
        question: 'Quale norma definisce i requisiti di un ISMS?',
        options: options('ISO 27001', 'ISO 27002', 'ISO 27005'),
      }
    if (other && !en && s.purpose === 'core' && s.seconds === 60)
      return {
        question: 'Perché usare più barriere?',
        options: options(
          'Limitare i danni di un guasto',
          'Evitare ogni verifica',
          'Condividere tutti i permessi',
        ),
      }
    if (!en && !other) {
      if (s.purpose === 'inline') return bodies.choice
      if (s.purpose === 'reserve')
        return variant
          ? {
              question: 'Quale autorizzazione serve al medico di turno?',
              options: options(
                'Lettura della cartella durante il turno',
                'Scrittura su tutte le cartelle',
                'Amministrazione del reparto',
              ),
            }
          : {
              question: 'Un collega verifica una fattura oggi. Quale permesso scegli?',
              options: options(
                'Lettura della fattura fino a stasera',
                'Modifica della fattura fino a stasera',
                'Lettura senza scadenza',
              ),
            }
      if (s.purpose === 'consolidation')
        return {
          question: 'Come chiudi una collaborazione?',
          options: options(
            'Revoca dei permessi',
            'Conservazione degli accessi',
            'Condivisione della password',
          ),
        }
      if (s.type === 'choiceJustify')
        return {
          question: 'Quale accesso dai al revisore? Motiva in una frase.',
          options: options(
            'Lettura temporanea del registro',
            'Modifica del registro',
            'Lettura permanente del registro',
          ),
        }
      if (s.seconds === 60)
        return {
          question: 'A cosa serve il privilegio minimo?',
          options: options('Limitare i danni', 'Aumentare le password', 'Duplicare i dati'),
        }
      return {
        question: 'Quale accesso riduce i rischi?',
        options: options(
          'Accesso al solo file richiesto',
          'Accesso a tutto il server',
          'Accesso in scrittura',
        ),
      }
    }
    const example = {
      inline: en ? 'report' : 'documento',
      core: s.difficulty === 3 ? (en ? 'record' : 'registro') : en ? 'file' : 'archivio',
      consolidation: en ? 'invoice' : 'fattura',
      reserve: en ? 'contract' : 'contratto',
    }[s.purpose]
    return en
      ? {
          question: other
            ? 'How do you protect the ' + example + '?'
            : 'How do you grant access to the ' + example + '?',
          options: other
            ? options(
                'Independent controls on the ' + example,
                'No controls on the ' + example,
                'One shared control on the ' + example,
              )
            : options(
                'Read the ' + example + ' today',
                'Edit the ' + example,
                'Read the ' + example + ' forever',
              ),
        }
      : {
          question: 'Come difendi il ' + example + '?',
          options: options(
            'Controlli indipendenti sul ' + example,
            'Un solo controllo sul ' + example,
            'Nessun controllo sul ' + example,
          ),
        }
  }
  const written = en
    ? {
        model: 'I would give read-only access until the end of the day.',
        criteria: ['Read-only access', 'Limit the time'],
      }
    : { model: bodies.case.model, criteria: bodies.case.criteria }
  let body
  if (s.type === 'choice' || s.type === 'choiceJustify')
    body = { ...choice(), ...(s.type === 'choiceJustify' ? written : {}) }
  else if (s.purpose === 'joint')
    body = {
      question: en
        ? 'How do independent layers support least privilege?'
        : 'Come colleghi privilegi minimi e controlli indipendenti?',
      ...written,
      connection: 2,
      criteria: [
        written.criteria[0],
        en
          ? 'Connect permission limits to independent layers'
          : 'Collega i permessi limitati ai diversi livelli di controllo',
      ],
    }
  else if (s.type === 'case')
    body = {
      ...written,
      context: en ? 'Marta has to read one report today.' : 'Marta deve leggere un report oggi.',
      question: other
        ? en
          ? 'What safeguards do you choose?'
          : 'Quali controlli scegli per Marta?'
        : en
          ? 'Which permissions do you give Marta?'
          : bodies.case.question,
    }
  else if (en && s.type === 'cloze')
    body = {
      question: 'Complete the sentence.',
      text: 'Minimum access is called least ___.',
      gaps: [{ answer: 'privilege', accept: [] }],
    }
  else if (en && s.type === 'match')
    body = {
      question: 'Match the terms.',
      pairs: [
        { left: 'Least privilege', right: 'Minimum access' },
        { left: 'Defense in depth', right: 'Several layers' },
        { left: 'Fail secure', right: 'Block on failure' },
      ],
    }
  else body = structuredClone(bodies[s.type])
  if (s.objective.startsWith('Tema ') || s.objective.startsWith('Zero Trust')) {
    body.question += ' ' + s.objective
    if (body.options) body.options = body.options.map((o) => ({ ...o, text: o.text + ' ' + s.objective }))
    if (body.gaps) body.gaps = [{ answer: s.objective, accept: [] }]
  }
  const item = { ...basic, ...body }
  return rules.alter ? rules.alter(item, s, input) : item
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
  const call = {
    kind,
    model: body.model,
    effort: body.reasoning?.effort,
    images,
    input,
    repair,
    inputBytes: Buffer.byteLength(text) + Buffer.byteLength(body.instructions),
  }
  seen.push(call)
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
  Object.assign(call, { bytes: Buffer.byteLength(output), output })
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
