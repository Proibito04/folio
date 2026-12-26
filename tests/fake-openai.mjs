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
  omitLesson: '',
}

const outputs = {
  skeleton: (input) => {
    const pages = input.sources.flatMap((s) => s.pages.map((p) => p.id))
    if (input.recover && input.sources.every((s) => s.pages.every((p) => p.text === 'Copyright notice')))
      return { modules: [], skipped: [{ pages, reason: 'Copyright' }] }
    // A course with this name gets three small modules, to generate them together.
    if (/^(Parallel|Lecture)/.test(input.course))
      return {
        exam: '',
        skipped: [],
        modules: ['Uno', 'Due', 'Tre'].map((title, i) => ({
          lecture: input.course.startsWith('Lecture') ? 'Lezione sulle reti' : 'Modulo ' + title,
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
          lecture: input.existing.length ? 'Zero Trust' : 'Principi di sicurezza',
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
        {
          lecture: 'Inventato',
          title: 'Inventato',
          goal: 'x',
          parts: [{ title: 'x', objectives: [objective('x', 'S7:1')] }],
        },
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
    const quiz = permissionQuestions(en ? '«Audits»' : '«Verifiche»', en, true)
    return {
      lang,
      skill,
      type: 'choice',
      followUps: input.stages.slice(1).map((stage) => {
        const [question, ...choices] = quiz[stage]
        const options = choices.map(([text, why, correct = false]) => ({ text, why, correct }))
        return { stage, question, options }
      }),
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
  priorities: (input) => {
    const quote = 'limitare i permessi al minimo indispensabile'
    const proposal = {
      matches: input.advice.includes(quote) ? [{ topic: 'O1', score: 9, quote }] : [],
      unmatched: [],
    }
    return rules.alter ? rules.alter(proposal) : proposal
  },
  clarify: (input) => ({
    reply: input.exercise.example
      ? 'Only that report is needed for the task.'
      : input.history.length
        ? 'Quando finisce il compito, togli il permesso.'
        : 'Pensa a una chiave che apre solo la porta necessaria.',
  }),
  english: ({ studentAnswer }) => {
    const quote = studentAnswer.slice(0, 400)
    return {
      clarity: 'understandable',
      corrections: [
        { original: quote, better: quote, why: 'La frase è già corretta.' },
        { original: 'must to give', better: 'must give', why: 'Dopo must non si usa to.' },
      ],
    }
  },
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
function lesson(input, request) {
  const full = fullLesson()
  const content = request?.input[0].content
  if (
    input.course.startsWith('Illustrated ') &&
    input.objectives[0].pages.includes('S1:2') &&
    Array.isArray(content) &&
    content.some(
      (item) => item.type === 'input_image' && item.image_url.startsWith('data:image/jpeg;base64,'),
    )
  )
    full.blocks.splice(2, 0, {
      type: 'figure',
      title: 'Il permesso di Marta',
      caption:
        input.objectives[0].scope.depth === 'concept'
          ? 'La freccia indica che Marta può soltanto leggere il report.'
          : 'La freccia indica la **sola lettura** del report. Marta può consultarlo senza modificarlo.',
      box: [50, 450, 950, 900],
    })
  const blocks = input.objectives.flatMap((objective) => {
    const body =
      objective.scope.depth === 'concept'
        ? full.blocks.filter((block) => ['text', 'figure', 'example'].includes(block.type))
        : full.blocks
    return body
      .filter((block) =>
        rules.omitLesson === 'explanation'
          ? !['text', 'definition'].includes(block.type)
          : rules.omitLesson !== block.type,
      )
      .map((block) => ({ ...block, objective: objective.id, pages: objective.pages }))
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

// Each quiz has a distinct resource so retries can reuse the same slot. The
// server shuffles answers after validating the whole exercise.
function followUps(slot, en, layers, variant) {
  const say = (it, english) => (en ? english : it)
  const files = {
    inline: say('Spese', 'Expenses'),
    core:
      slot.seconds === 60
        ? say('Rimborsi', 'Refunds')
        : slot.difficulty === 3
          ? say('Contratti', 'Contracts')
          : say('Ordini', 'Orders'),
    consolidation: say('Fornitori', 'Suppliers'),
    reserve: variant
      ? say('Visite', 'Visits')
      : slot.skill === 'apply'
        ? say('Consegne', 'Deliveries')
        : say('Preventivi', 'Quotes'),
  }
  const suffix = /^(Tema |Zero Trust)/.test(slot.objective) ? ' ' + slot.objective : ''
  const file =
    '«' + (slot.choiceCount === 10 ? say('Revisioni', 'Audits') : files[slot.purpose]) + suffix + '»'
  const short = slot.choiceCount === 3 && (slot.purpose === 'inline' || slot.seconds === 60)
  const questions = layers ? layerQuestions : permissionQuestions
  const quiz = questions(file, en, short)
  // Repeated stages need different prompts. The even-numbered questions
  // have two correct answers, including in the concept-only progression.
  const test = slot.choiceCount === 10 && [
    quiz.distinguish,
    questions(file, en, true).compare,
    quiz.compareMultiple,
    quiz.compare,
    quiz.infer,
    questions(file, en, true).apply,
    quiz.applyMultiple,
    quiz.apply,
    quiz.transferMultiple,
  ]
  return slot.stages.slice(1).map((stage, i) => {
    const [question, ...choices] = test ? test[i] : quiz[stage]
    const options = choices.map(([text, why, correct = false]) => ({ text, why, correct }))
    return { stage, question, options }
  })
}

function layerQuestions(file, en, short) {
  if (short)
    return {
      compare: en
        ? [
            'Which safeguards protect ' + file + ' in different ways?',
            ['Sign-in and encryption of ' + file, 'They protect access and the stored data.', true],
            ['Two identical login forms', 'Both rely on the same check.'],
            ['Two links to the same form', 'Another link adds no barrier.'],
          ]
        : [
            'Quali misure proteggono ' + file + ' in modi diversi?',
            ['Login e cifratura di ' + file, 'Proteggono l’accesso e i dati salvati.', true],
            ['Due schermate di login identiche', 'Entrambe usano lo stesso controllo.'],
            ['Due link alla stessa schermata', 'Un link in più non aggiunge una barriera.'],
          ],
      apply: en
        ? [
            'Someone steals a copy of ' + file + '. What still protects the contents?',
            ['Encryption of ' + file, 'Reading the file requires a separate key.', true],
            ['The portal password', 'The copy is already outside the portal.'],
            ['A different portal address', 'The address does not affect the copy.'],
          ]
        : [
            'Qualcuno sottrae una copia di ' + file + '. Cosa protegge ancora il contenuto?',
            ['Cifratura di ' + file, 'Per leggere il file serve una chiave separata.', true],
            ['La password del portale', 'La copia è già fuori dal portale.'],
            ['Un altro indirizzo del portale', 'Il cambio di indirizzo non protegge la copia.'],
          ],
    }
  return {
    compareMultiple: en
      ? [
          'Which controls can detect an unexpected change to ' + file + '?',
          ['Compare ' + file + ' with a trusted copy', 'A difference shows a change.', true],
          ['Monitor file writes', 'Each write can trigger a check.', true],
          ['Hide the file name', 'This does not detect changes.'],
        ]
      : [
          'Quali controlli possono rilevare una modifica inattesa di ' + file + '?',
          ['Confronto di ' + file + ' con una copia fidata', 'La differenza rivela la modifica.', true],
          ['Monitoraggio delle scritture', 'Ogni scrittura può attivare un controllo.', true],
          ['Nome del file nascosto', 'Nascondere il nome non rileva modifiche.'],
        ],
    applyMultiple: en
      ? [
          'A shared computer displays ' + file + '. What limits access when the user leaves?',
          ['Lock the screen automatically', 'A passerby must unlock it.', true],
          ['End the session for ' + file + ' on inactivity', 'Opening it again requires sign-in.', true],
          ['Rename the shortcut', 'The open document remains visible.'],
        ]
      : [
          'Un PC condiviso mostra ' + file + '. Cosa limita gli accessi quando la persona si allontana?',
          ['Blocco automatico dello schermo', 'Chi passa deve sbloccarlo.', true],
          ['Chiusura della sessione di ' + file + ' per inattività', 'Serve un nuovo accesso.', true],
          ['Cambio del nome del collegamento', 'Il documento aperto resta visibile.'],
        ],
    transferMultiple: en
      ? [
          'Which copies of ' + file + ' would survive the loss of the original disk?',
          ['Backup of ' + file + ' on a separate disk', 'The disks are independent.', true],
          ['A verified copy at another site', 'It uses separate storage.', true],
          ['A second folder on the same disk', 'Both folders would be lost.'],
        ]
      : [
          'Quali copie di ' + file + ' restano disponibili se si guasta il disco originale?',
          ['Backup di ' + file + ' su un disco separato', 'I dischi sono indipendenti.', true],
          ['Una copia verificata in un’altra sede', 'Usa uno spazio di archiviazione diverso.', true],
          ['Una seconda cartella sullo stesso disco', 'Si perderebbero entrambe le cartelle.'],
        ],
    distinguish: en
      ? [
          'Which changes add an independent layer for ' + file + '? Select the valid measures.',
          ['Check permissions on ' + file, 'This limits signed-in users too.', true],
          ['Encrypt with a separate key', 'A stolen copy remains unreadable.', true],
          ['Repeat the same check', 'One flaw can defeat both checks.'],
        ]
      : [
          'Quali misure aggiungono una barriera indipendente per ' + file + '?',
          ['Controllo dei permessi su ' + file, 'Limita anche chi ha già effettuato l’accesso.', true],
          ['Cifratura con chiave separata', 'Un file sottratto rimane illeggibile.', true],
          ['Ripetizione dello stesso controllo', 'Lo stesso difetto può annullare entrambe le verifiche.'],
        ],
    compare: en
      ? [
          'If the password is stolen, what still protects ' + file + '?',
          ['Device approval for ' + file, 'The password alone is insufficient.', true],
          ['Ask for the same password again', 'The thief can enter it twice.'],
          ['Check the password length', 'A long password can still be stolen.'],
        ]
      : [
          'Se la password è rubata, cosa protegge ancora ' + file + '?',
          [
            'Conferma da un dispositivo registrato per ' + file,
            'Chi ha la password deve anche avere il dispositivo.',
            true,
          ],
          ['Seconda richiesta della password', 'Chi ha rubato la password può ripeterla.'],
          ['Controllo della lunghezza della password', 'Una password lunga può comunque essere rubata.'],
        ],
    infer: en
      ? [
          'The network filter fails. Which measures still restrict access to ' +
            file +
            '? Select the valid measures.',
          ['Local permissions on ' + file, 'The server checks them independently.', true],
          ['Sign-in inside the app', 'The app can still verify identity.', true],
          ['Tighter rules on that filter', 'The failed filter enforces no rules.'],
        ]
      : [
          'Un guasto disattiva il filtro di rete. Quali misure limitano ancora l’accesso a ' + file + '?',
          ['Permessi locali su ' + file, 'Il server li verifica autonomamente.', true],
          ['Autenticazione nell’applicazione', 'Rimane attiva dopo il guasto del filtro.', true],
          ['Regola più severa nello stesso filtro', 'Il filtro inattivo non applica le regole.'],
        ],
    apply: en
      ? [
          'The portal is public. How can you restrict downloads of ' + file + '?',
          ['Verify the role on each download of ' + file, 'The server checks direct links too.', true],
          ['Hide the menu link', 'A direct link still works.'],
          ['Record downloads in a log', 'A log helps after the download.'],
        ]
      : [
          'Il portale è pubblico. Come eviti che chiunque scarichi ' + file + '?',
          [
            'Verificare il ruolo per ogni download di ' + file,
            'La verifica sul server vale anche per i link diretti.',
            true,
          ],
          ['Nascondere il collegamento nel menu', 'Il collegamento diretto resta valido.'],
          ['Registrare i download in un diario', 'Il registro permette di indagare dopo il fatto.'],
        ],
    transfer: en
      ? [
          'A disk failure corrupts ' + file + ' and all copies on that disk. How can you ensure recovery?',
          [
            'Tested backup of ' + file + ' on a separate disk',
            'A separate disk survives that failure.',
            true,
          ],
          ['More copies in other folders', 'The folders still share the failed disk.'],
          ['Encryption of local copies', 'Encryption protects confidentiality, not disk availability.'],
        ]
      : [
          'Un guasto danneggia ' + file + ' e le copie sullo stesso disco. Come garantisci il recupero?',
          [
            'Copia verificata di ' + file + ' su un disco separato',
            'Il secondo disco resta disponibile.',
            true,
          ],
          ['Più copie in cartelle diverse', 'Le cartelle condividono il disco guasto.'],
          ['Cifratura delle copie locali', 'La cifratura protegge la riservatezza, non recupera il disco.'],
        ],
  }
}

function permissionQuestions(file, en, short) {
  if (short)
    return {
      compare: en
        ? [
            'Which action on ' + file + ' is read-only?',
            ['View ' + file, 'Viewing leaves the data intact.', true],
            ['Rename the file', 'The name would change.'],
            ['Correct a line', 'The contents would change.'],
          ]
        : [
            'Quale azione su ' + file + ' richiede solo la lettura?',
            ['Consultare ' + file, 'La consultazione lascia intatti i dati.', true],
            ['Rinominare il file', 'Cambierebbe il nome.'],
            ['Correggere una riga', 'Cambierebbe il contenuto.'],
          ],
      apply: en
        ? [
            'An intern needs ' + file + ' for one shift. When should access end?',
            ['When the task on ' + file + ' ends', 'The access then serves no purpose.', true],
            ['At the end of the month', 'The need only lasts one shift.'],
            ['When the internship ends', 'That would cover unrelated tasks too.'],
          ]
        : [
            'Una stagista usa ' + file + ' per un turno. Quando scade l’accesso?',
            ['Quando termina il lavoro su ' + file, 'Da quel momento non serve più.', true],
            ['Alla fine del mese', 'La necessità dura un solo turno.'],
            ['Alla fine dello stage', 'Il permesso coprirebbe anche altri compiti.'],
          ],
    }
  return {
    compareMultiple: en
      ? [
          'Which actions on ' + file + ' leave the contents unchanged?',
          ['View a page of ' + file, 'Viewing does not alter the page.', true],
          ['Search for a word', 'Searching only reads the text.', true],
          ['Remove an empty row', 'This changes the document.'],
        ]
      : [
          'Quali operazioni lasciano invariato il contenuto di ' + file + '?',
          ['Consultare una pagina di ' + file, 'La consultazione lascia intatta la pagina.', true],
          ['Cercare una parola', 'La ricerca legge solo il testo.', true],
          ['Eliminare una riga vuota', 'Si modifica il documento.'],
        ],
    applyMultiple: en
      ? [
          'An editor must now only read ' + file + '. What should change?',
          ['Remove edit rights on ' + file, 'The new role requires no edits.', true],
          ['Keep viewing rights', 'The new role still requires reading.', true],
          ['Grant permission to share', 'No other readers are involved.'],
        ]
      : [
          'Un redattore ora deve solo leggere ' + file + '. Come adegui i permessi?',
          ['Revocare la modifica di ' + file, 'Il nuovo ruolo non richiede modifiche.', true],
          ['Conservare la lettura', 'La consultazione è ancora necessaria.', true],
          ['Autorizzare la condivisione', 'Il compito non coinvolge altri lettori.'],
        ],
    transferMultiple: en
      ? [
          'A new auditor takes over the review of ' + file + '. Which steps limit access?',
          ['Remove the previous auditor’s access to ' + file, 'The old assignment has ended.', true],
          ['Grant the new auditor temporary read access', 'Only the current task is covered.', true],
          ['Share the original account', 'The previous auditor could still use it.'],
        ]
      : [
          'Cambia il revisore di ' + file + '. Quali azioni limitano gli accessi?',
          ['Revocare al primo revisore l’accesso a ' + file, 'Il suo incarico è terminato.', true],
          ['Dare al nuovo revisore la lettura temporanea', 'Il permesso copre il compito attuale.', true],
          ['Condividere il vecchio account', 'Il primo revisore potrebbe ancora usarlo.'],
        ],
    distinguish: en
      ? [
          'Which permissions exceed the need to read ' + file + '? Select all that apply.',
          ['Edit ' + file, 'Reading needs no edits.', true],
          ['Share the file', 'The task involves no other readers.', true],
          ['Open the file', 'Opening the file is necessary to read it.'],
        ]
      : [
          'Per leggere ' + file + ', quali permessi sono superflui?',
          ['Modificare ' + file, 'La consultazione non richiede modifiche.', true],
          ['Condividere il file', 'Il compito non prevede altri lettori.', true],
          ['Aprire il file', 'Aprirlo è necessario per consultarlo.'],
        ],
    compare: en
      ? [
          'One value in ' + file + ' needs correction. Which permission is the minimum needed?',
          ['Edit the affected value in ' + file, 'Only the relevant value can change.', true],
          ['Read that value', 'Read access cannot change a value.'],
          ['Edit the entire folder', 'Unrelated files could also change.'],
        ]
      : [
          'Serve correggere un dato in ' + file + '. Qual è il permesso minimo necessario?',
          [
            'Modifica del solo dato in ' + file,
            'La correzione è possibile e gli altri dati sono protetti.',
            true,
          ],
          ['Lettura del singolo dato', 'La lettura non permette di correggerlo.'],
          ['Modifica di tutta la cartella', 'Si potrebbero alterare anche altri file.'],
        ],
    infer: en
      ? [
          'An account must read ' + file + ' today. Which restrictions are both needed?',
          ['Read-only access to ' + file, 'This limits both the file and the action.', true],
          ['Expire when the task ends', 'This prevents later access.', true],
          ['Write access during the shift', 'A short duration does not justify writes.'],
        ]
      : [
          'Un account deve leggere ' + file + ' oggi. Quali vincoli servono insieme?',
          ['Sola lettura di ' + file, 'Limita sia il file sia l’operazione.', true],
          ['Scadenza alla fine del compito', 'Evita accessi successivi.', true],
          ['Scrittura per il solo turno', 'La durata breve non giustifica la scrittura.'],
        ],
    apply: en
      ? [
          'A review of ' + file + ' ends early. What should happen to access?',
          ['Revoke access to ' + file + ' now', 'The task is complete.', true],
          ['Wait until the planned expiry', 'Access would outlast the need.'],
          ['Keep read access', 'Even reading is now unnecessary.'],
        ]
      : [
          'La verifica di ' + file + ' finisce prima del previsto. Come gestisci l’accesso?',
          ['Revocare subito l’accesso a ' + file, 'Il compito è concluso.', true],
          ['Aspettare la scadenza prevista', 'Rimarrebbe un intervallo di accesso inutile.'],
          ['Mantenere la sola lettura', 'Anche la lettura è ormai superflua.'],
        ],
    transfer: en
      ? [
          'A colleague takes over the audit of ' + file + '. How can access stay limited and traceable?',
          [
            'Move the temporary permission on ' + file + ' to the new account',
            'Only the active reviewer retains access.',
            true,
          ],
          [
            'Copy the permission until the shift ends',
            'The original account would retain unnecessary access.',
          ],
          ['Share the original account', 'Actions could not be tied to one person.'],
        ]
      : [
          'Una collega subentra nella verifica di ' + file + '. Come mantieni accessi minimi e tracciabili?',
          [
            'Trasferire il permesso temporaneo su ' + file + ' al nuovo account',
            'Resta autorizzato solo chi svolge il compito.',
            true,
          ],
          ['Duplicare il permesso fino a fine turno', 'Il primo account manterrebbe un accesso inutile.'],
          ['Usare lo stesso account per entrambi', 'Non si potrebbe distinguere chi ha agito.'],
        ],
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
      if (s.seconds === 210)
        return {
          question: 'Quali permessi rimangono al termine della revisione?',
          options: options(
            'Nessun accesso al registro',
            'Lettura per un altro anno',
            'Scrittura su tutto il registro',
          ),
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
  if (s.choiceCount) body.followUps = followUps(s, en, other, variant)
  const item = { ...basic, ...body }
  if (s.scope.depth === 'concept' && s.type === 'choice' && input.avoid.includes(item.question)) {
    const prefix = en ? 'Example · ' : 'Esempio · '
    for (const q of [item, ...(item.followUps ?? [])]) {
      q.question = prefix + q.question
      q.options = q.options.map((o) => ({ ...o, text: prefix + o.text }))
    }
  }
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
    instructions: body.instructions,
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
