import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  Check,
  Clock3,
  Download,
  Pencil,
  RefreshCw,
  Route,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import { message, request, type Actions } from '../lib/client'
import {
  approve,
  needsApproval,
  openGaps,
  partMinutes,
  partProgress,
  partReviewDay,
  type Contents,
  type Effort,
  type Job,
  type JobError,
  type PathModule,
  type Role,
  type StudyPath,
} from '../lib/path'
import { eligibleSource, teaches, teachingPage } from '../lib/source-eligibility'
import { outlineKey, pathLectures, unassignedPages, unassignedReason } from '../lib/lectures'
import { scopedContents, missingObjectives, practiceGaps, practiceNeeds } from '../lib/scope'
import { ReviewCard } from './ReviewCard'
import { Depth, UndoScope } from './Depth'
import { DownloadLessons } from './Download'
import { Priorities } from './Priorities'
import {
  buildPlan,
  estimatePlan,
  pendingRecaps,
  startPlace,
  restoreDrafts,
  reconcilePlan,
  studyAttempts,
} from '../lib/session'
import { drawPages } from '../lib/pdf'
import { statusFor } from '../lib/planner'
import type { Place, Ref } from '../lib/types'
import { Modal, Paused, References } from './Common'
import { TimeOfDayPhoto } from './TimeOfDayPhoto'
import { EnglishMistakes } from './English'
import { move } from './Exercise'
import { dayName, Finished, Player, type LessonNavigation } from './Player'
import styles from './Path.module.css'

interface Snapshot {
  path: StudyPath
  contents: Contents
  images: string[]
  ready: string[]
  jobs: Job[]
  jobErrors: JobError[]
}

export function usePath(book: string) {
  const [data, setData] = useState<Snapshot>()
  const [error, setError] = useState('')
  const url = 'path?book=' + encodeURIComponent(book)
  const refresh = useCallback(async () => {
    try {
      setData(await request(url))
      setError('')
    } catch (e) {
      setError(message(e))
    }
  }, [url])
  useEffect(() => {
    void refresh()
    const changed = () => void refresh()
    window.addEventListener('folio-reserve-added', changed)
    return () => window.removeEventListener('folio-reserve-added', changed)
  }, [refresh])
  const known = useRef(data)
  known.current = data
  const running = !!data?.jobs.length
  useEffect(() => {
    if (!running) return
    const timer = setInterval(async () => {
      try {
        const next: Snapshot = await request(url + '&light=1')
        // A repair changes an existing part without changing the ready count.
        if (
          !next.jobs.length ||
          next.ready.length !== known.current?.ready.length ||
          known.current.jobs.some((job) => !next.jobs.some((j) => j.module === job.module))
        )
          await refresh()
        else setData((old) => old && { ...old, jobs: next.jobs, jobErrors: next.jobErrors })
      } catch {}
    }, 2500)
    return () => clearInterval(timer)
  }, [running, url, refresh])
  const act = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        setError('')
        const next: Snapshot = await request('path', { ...body, book })
        setData(next)
        return next
      } catch (e) {
        setError(message(e))
      }
    },
    [book],
  )
  return { data, setData, error, act }
}

const newPlace = (kind: Place['kind'], parts: string[], exercises: string[] = []): Place => ({
  id: crypto.randomUUID(),
  kind,
  parts,
  exercises,
  step: 0,
  seconds: 0,
})

/** Study and overdue reviews have independent actions. */
function useNext(actions: Actions, data?: Snapshot) {
  const { book, update, go } = actions
  const contents = useMemo(
    () => scopedContents(book.course, data?.contents ?? {}),
    [book.course, data?.contents],
  )
  const start = (place: Place, remaining = false) => {
    update({
      place: restoreDrafts(
        startPlace(place, contents, book.course, place.parts.length === 2 ? 90 : partMinutes, remaining),
        book,
      ),
    })
    go('Percorso')
  }
  const parts = data?.path.modules.flatMap((m) => m.parts.map((p) => ({ module: m, part: p }))) ?? []
  const missing = parts.filter(
    ({ part }) =>
      !partProgress(part.id, contents, book.course).complete ||
      missingObjectives(book.course, part, contents).length > 0,
  )
  const next = missing[0]
  return {
    contents,
    start,
    parts,
    missing,
    next,
  }
}

export function NextCard({
  actions,
  data,
  open,
  hero = false,
}: {
  actions: Actions
  data: Snapshot
  open?: (module: PathModule) => void
  hero?: boolean
}) {
  const { next, contents, start } = useNext(actions, data)
  const { place, course } = actions.book
  if (place)
    return (
      <>
        <h1>Riprendi da qui</h1>
        <p>
          {place.paused
            ? place.kind === 'review'
              ? 'Ripasso in pausa.'
              : 'Lezione in pausa.'
            : 'Hai una sessione in corso.'}
        </p>
        <button
          className="primary start"
          disabled={place.paused && actions.saveStatus !== 'saved'}
          onClick={actions.resume}
        >
          Continua <ArrowRight size={19} />
        </button>
      </>
    )
  if (!next)
    return (
      <div className={hero ? '' : 'inset ' + styles.notice}>
        <strong>Hai completato tutte le parti del percorso.</strong>
        {(hero || open) && (
          <button
            className="secondary"
            onClick={() => (open ? open(data.path.modules.at(-1)!) : actions.go('Percorso'))}
          >
            Apri il percorso
          </button>
        )}
      </div>
    )
  const { part, module } = next
  const { total, done } = partProgress(part.id, contents, course)
  const job = data.jobs.find((j) => j.module === module.id)
  const left = total - done
  const needsItem = missingObjectives(course, part, contents).length > 0
  const estimate = contents[part.id]
    ? estimatePlan(buildPlan([part.id], 50, contents, studyAttempts(course), done > 0))
    : partMinutes
  const ready = !!contents[part.id] && !(needsItem && left === 0)
  const label =
    needsItem && !job
      ? 'Verifica le sostituzioni'
      : job?.queued
        ? 'In coda'
        : job
          ? 'In preparazione…'
          : 'Genera il prossimo modulo'
  return (
    <section aria-label="Prossima lezione" className={hero ? 'stack' : 'inset ' + styles.notice}>
      <span>
        {hero ? <h1>Prossima lezione</h1> : <small>Prossima lezione</small>}
        <strong>{part.title}</strong>
        <small>
          {module.title} · {estimate || partMinutes} min
        </small>
      </span>
      <button
        className="primary"
        disabled={!ready && !!job}
        onClick={() => {
          if (!ready) {
            if (open) open(module)
            else actions.go('Percorso')
            return
          }
          start(newPlace('study', [part.id]), done > 0)
        }}
      >
        {ready
          ? done
            ? 'Completa ' + left + (left === 1 ? ' esercizio' : ' esercizi')
            : 'Inizia la lezione'
          : label}
        <ArrowRight size={17} />
      </button>
    </section>
  )
}

export function Recaps({ actions, data }: { actions: Actions; data: Snapshot }) {
  const { contents, start } = useNext(actions, data)
  const recaps = pendingRecaps(actions.book, contents)
  return recaps.map((step) => (
    <div key={step.id} className={'inset ' + styles.notice}>
      <span>
        <strong>Riepilogo da completare{step.reason?.includes('due parti') ? ' · Parti A e B' : ''}</strong>
        <small>{actions.book.course.objectives.find((o) => o.id === step.objectiveId)?.title}</small>
      </span>
      <button
        className="secondary"
        onClick={() => {
          start({
            ...newPlace('study', step.part ? [step.part] : []),
            plan: [step],
            minutes: step.seconds / 60,
            startedAt: Date.now(),
          })
        }}
      >
        Riprendi il riepilogo · {step.seconds / 60} min
      </button>
    </div>
  ))
}

export function PathToday(actions: Actions) {
  const { book, today } = actions
  const { data, error } = usePath(book.id)
  const { start, parts, missing } = useNext(actions, data)
  const { course, place } = book
  const days = course.examDate
    ? Math.round((Date.parse(course.examDate) - Date.parse(today)) / 86400000)
    : undefined
  const rate = days && days > 0 ? Math.ceil(missing.length / days) : 0

  const upcoming = course.objectives
    .filter((o) => o.guided)
    .map((o) => ({ o, status: dueDate(actions, o.id) }))
    .filter((x) => x.status && x.status > today)
    .sort((a, b) => a.status!.localeCompare(b.status!))
  return (
    <div lang="it">
      <section className="hero">
        <TimeOfDayPhoto className="heroArt" />
        <div className="heroContent">
          <div className="date">
            <CalendarDays size={18} />
            {new Date(today + 'T12:00:00').toLocaleDateString('it-IT', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </div>
          {data ? <NextCard actions={actions} data={data} hero /> : <p>{error || 'Carico il percorso…'}</p>}
        </div>
      </section>
      {data && <ReviewCard actions={actions} contents={data.contents} start={start} />}
      <div className="dashboard">
        <section className="panel stack">
          <h2>Ripassi e lacune</h2>
          {data && !place && <Recaps actions={actions} data={data} />}
          <Gaps actions={actions} />
          {upcoming.length > 0 && (
            <p className="small">
              Prossimo ripasso {dayName(upcoming[0].status!, today)} · {upcoming[0].o.title}
            </p>
          )}
        </section>
        <section className="panel stack">
          <h2>Verso l’esame</h2>
          <div>
            <div className="spread small">
              <span>Parti completate</span>
              <span className="counts">
                <strong>{parts.length - missing.length}</strong> / {parts.length}
              </span>
            </div>
            <div className="meter">
              <div style={{ width: (parts.length ? (1 - missing.length / parts.length) * 100 : 0) + '%' }} />
            </div>
          </div>
          {days !== undefined && days >= 0 && (
            <p className="small">
              {days === 0
                ? 'L’esame è oggi.'
                : days === 1
                  ? 'Manca un giorno.'
                  : 'Mancano ' + days + ' giorni.'}
              {rate > 0 &&
                ' Per finire in tempo prevedi ' +
                  rate +
                  (rate === 1 ? ' parte' : ' parti') +
                  ' al giorno, più i ripassi.'}
            </p>
          )}
          <div className="row wrap">
            <button className="link" onClick={actions.history}>
              Storico delle risposte
            </button>
            <EnglishMistakes course={course} />
          </div>
        </section>
      </div>
    </div>
  )
}
function dueDate({ book, today }: Actions, id: string) {
  const status = statusFor(book.course, id, today)
  return status.attempted ? status.due : undefined
}

function Gaps({ actions }: { actions: Actions }) {
  const gaps = openGaps(actions.book.course, actions.today)
  if (!gaps.length)
    return <p>Nessuna lacuna aperta. Qui troverai i punti sbagliati o incompleti, con la data del ripasso.</p>
  return (
    <ul className={styles.gaps}>
      {gaps.map(({ objective, status, gap }) => (
        <li key={objective.id}>
          <div className="spread">
            <strong>{objective.title}</strong>
            <span className="tag practice">{dayName(status.due, actions.today)}</span>
          </div>
          <small>
            {gap}
            {status.sure ? ' · Eri molto sicuro' : ''}
          </small>
        </li>
      ))}
    </ul>
  )
}

export function PathPage({ navigation, ...actions }: Actions & { navigation: LessonNavigation }) {
  const { book, today, update } = actions
  const { course } = book
  const { data, setData, error, act } = usePath(book.id)
  const { contents, start } = useNext(actions, data)
  const [ended, setEnded] = useState<Place>()
  const editingBase = useRef('')
  const [editing, setEditing] = useState<{ id: string; title: string; lecture: string }[]>()
  const [settings, setSettings] = useState(false)
  // The module to download first, or none to start from all of them.
  const [downloading, setDownloading] = useState<{ module?: string }>()
  const [preparing, setPreparing] = useState('')
  // Modules whose pages are being drawn here, before the server can start on them.
  const [drawing, setDrawing] = useState<string[]>([])
  const drawn = useRef(new Set<string>())
  const line = useRef(Promise.resolve())
  useEffect(() => {
    if (book.place) setEnded(undefined)
  }, [book.place?.id])
  const pendingSteps = book.place?.plan?.filter((s) => s.phase === 'pending') ?? []
  const pendingStep = pendingSteps[0]
  const repairs = useMemo(() => {
    if (!data) return []
    return data.path.modules.filter((m) =>
      m.parts.some((p, index) => practiceGaps(course, p, index === 0, data.contents, contents)),
    )
  }, [course, contents, data?.path, data?.contents])
  const repair = (modules: PathModule[]) => void act({ action: 'repair', modules: modules.map((m) => m.id) })
  // Only reconcile a frozen plan when a previously missing question arrives.
  // Keep the original undo checkpoint, including its cursor and inputs.
  useEffect(() => {
    if (!data || !pendingStep) return
    const resolved = book.place?.plan?.some((step) => {
      if (step.phase !== 'pending') return false
      const part = data.path.modules.flatMap((m) => m.parts).find((p) => p.id === step.part)
      return (
        part &&
        contents[part.id] &&
        !missingObjectives(course, part, contents).some((o) => o.id === step.objectiveId)
      )
    })
    if (!resolved) return
    update((latest) => {
      const current = latest.place
      if (!current || current.id !== book.place?.id) return
      const next = reconcilePlan(latest.course, current, data.contents)
      return { place: { ...next, previousPlan: current.previousPlan } }
    })
  }, [data?.contents, book.place?.id, pendingStep?.id])
  if (book.place?.paused) return <Paused actions={actions} />
  if (!data) return <div className="loading">{error || 'Apro il percorso…'}</div>
  const { path, jobs, jobErrors } = data
  if (ended && !book.place)
    return (
      <>
        <Finished actions={actions} place={ended} close={() => setEnded(undefined)} />
        <NextCard actions={actions} data={data} open={() => setEnded(undefined)} />
        <Recaps actions={actions} data={data} />
        <ReviewCard actions={actions} contents={data.contents} start={start} />
      </>
    )
  if (book.place) {
    const pendingModules = repairs.filter((m) =>
      m.parts.some((p) => pendingSteps.some((s) => s.part === p.id)),
    )
    return (
      <Player
        key={book.place.id}
        actions={actions}
        navigation={navigation}
        path={path}
        contents={contents}
        raw={data.contents}
        replacement={{
          waiting: !!jobs.length,
          repair: pendingSteps.length > 1 && pendingModules.length ? () => repair(pendingModules) : undefined,
          request: (replace) => {
            const module = path.modules.find((m) =>
              m.parts.some((p) => p.objectives.some((o) => o.id === replace)),
            )
            if (module) void act({ action: 'generate', module: module.id, replace })
          },
          error:
            error ||
            jobErrors.find((failure) =>
              path.modules.some(
                (m) => m.id === failure.module && m.parts.some((p) => p.id === pendingStep?.part),
              ),
            )?.message,
        }}
        setPath={(change) => setData((d) => d && { ...d, path: { ...d.path, ...change } })}
        finished={setEnded}
      />
    )
  }

  const teaching = course.sources.filter((s) => teaches(s) && eligibleSource(course, s))
  const fresh = teaching.filter((s) => !path.covered.includes(s.id))
  const lectures = pathLectures(course, path.modules)
  const unassigned = unassignedPages(course, path)
  const skipped = path.skipped.filter((s) => s.reason !== unassignedReason)
  const draft = needsApproval(path, course)
  const outline = jobs.find((j) => j.kind === 'skeleton')
  const busy = jobs.length > 0 || !!preparing || drawing.length > 0

  // Diagrams are drawn here because the browser already has PDF.js. A page
  // that cannot be drawn is not a reason to stop: its text is still used.
  async function prepare(refs: Ref[]) {
    const have = new Set([...data!.images, ...drawn.current])
    for (const source of course.sources) {
      const pages = [
        ...new Set(
          refs
            .filter(
              (r) =>
                r.sourceId === source.id && teachingPage(course, r) && !have.has(source.id + ':' + r.page),
            )
            .map((r) => r.page),
        ),
      ]
      if (!source.pdf || !pages.length) continue
      let done = 0
      try {
        await drawPages(source.id, pages, async (page, image) => {
          setPreparing('Preparo le immagini di ' + source.name + ' · ' + ++done + ' di ' + pages.length)
          const saved = await fetch(
            '/api/path/image?' +
              new URLSearchParams({ book: book.id, source: source.id, page: String(page) }),
            { method: 'POST', body: image },
          )
          if (saved.ok) drawn.current.add(source.id + ':' + page)
        })
      } catch {}
    }
  }
  async function skeleton(extend: boolean, recover = false) {
    setPreparing('Preparo le pagine…')
    try {
      await prepare(
        recover
          ? unassigned
          : (extend ? fresh : teaching).flatMap((s) =>
              s.pages
                .filter((p) => p.needsAttention && !p.details)
                .map((p) => ({ sourceId: s.id, page: p.number })),
            ),
      )
      await act({ action: 'skeleton', extend, recover })
    } finally {
      setPreparing('')
    }
  }
  // Pages are drawn for one module at a time, because a phone has little memory.
  // The server then writes several modules together.
  function generate(module: PathModule) {
    setDrawing((ids) => [...ids, module.id])
    line.current = line.current.then(async () => {
      setPreparing('Preparo le pagine…')
      try {
        await prepare(module.parts.flatMap((p) => p.objectives.flatMap((o) => o.refs)))
        await act({ action: 'generate', module: module.id, lang: module.generation?.lang ?? path.lang })
      } finally {
        setPreparing('')
        setDrawing((ids) => ids.filter((id) => id !== module.id))
      }
    })
  }
  function confirmPath(next: StudyPath) {
    update({ course: approve(course, next), ...(!course.guided && { session: undefined }) })
  }
  async function saveEdit() {
    const next = await act({ action: 'edit', modules: editing, before: editingBase.current })
    if (!next) return
    setEditing(undefined)
    if (course.guided && !draft) update({ course: approve(course, next.path) })
  }

  const title = (
    <div className="pageTitle spread wrap">
      <div>
        <div className="eyebrow">Percorso di studio</div>
        <h1>{course.name}</h1>
        {path.modules.length > 0 && (
          <p>
            {lectures.length} {lectures.length === 1 ? 'lezione' : 'lezioni'} · {path.modules.length}{' '}
            {path.modules.length === 1 ? 'modulo' : 'moduli'} · 50 min per parte
            {path.modules.some((m) => m.parts.length === 2) && ', 90 min per due parti'}
          </p>
        )}
      </div>
      <div className="row wrap">
        <EnglishMistakes course={course} />
        {path.consent && (
          <button className="secondary" onClick={() => setSettings(true)}>
            <Settings2 size={17} />
            Impostazioni IA
          </button>
        )}
      </div>
    </div>
  )
  const outlineError = !outline && jobErrors.find((e) => !e.module)?.message
  const repairError = jobErrors.find((e) => repairs.some((m) => m.id === e.module))?.message
  const writing = jobs.filter((j) => !j.queued).length
  const queued = jobs.length - writing
  const progress = outline
    ? outline.label + '…'
    : (writing === 1 ? 'Preparo un modulo' : 'Preparo ' + writing + ' moduli') +
      (queued ? ' · ' + queued + ' in coda' : '…')
  const status = (
    <>
      {(error || outlineError || repairError) && (
        <div role="alert" className={styles.notice}>
          {error || outlineError || repairError}
        </div>
      )}
      {busy && (
        <div className={'inset ' + styles.notice} role="status">
          <span className={styles.spinner} aria-hidden />
          <span>
            <strong>{preparing || (jobs.length ? progress : 'Preparo le pagine…')}</strong>
            <small>
              {preparing || drawing.length
                ? 'Tieni aperto Folio finché le pagine non sono pronte.'
                : 'Può richiedere qualche minuto. Puoi lasciare questa pagina e tornare dopo.'}
            </small>
          </span>
        </div>
      )}
    </>
  )

  if (!path.modules.length)
    return (
      <div lang="it">
        {title}
        {status}
        <section className="panel empty">
          <Route size={30} />
          {!teaching.length ? (
            <>
              <h2>Parti dalle slide</h2>
              <p>
                Carica slide, appunti o note del professore. Poi l’IA li trasforma in un percorso a moduli.
              </p>
              <button className="primary" onClick={actions.add}>
                <Upload size={17} />
                Aggiungi materiale
              </button>
            </>
          ) : !actions.ai ? (
            <>
              <h2>Collega ChatGPT</h2>
              <p>Serve per scrivere le lezioni, preparare gli esercizi e correggere le risposte.</p>
              <button className="primary" onClick={actions.settings}>
                Apri le impostazioni
              </button>
            </>
          ) : !path.consent ? (
            <>
              <h2>Autorizza questo corso</h2>
              <p>
                Folio invierà a OpenAI, con il tuo piano ChatGPT, il testo e le immagini delle slide di «
                {course.name}», le tue risposte e le richieste di chiarimento, senza chiedertelo ogni volta.
                Gli esami messi da parte non vengono mai inviati. Puoi revocare l’autorizzazione quando vuoi.
              </p>
              <button className="primary" onClick={() => void act({ action: 'consent', value: true })}>
                <Check size={17} />
                Autorizza
              </button>
            </>
          ) : (
            <>
              <h2>Crea il percorso</h2>
              <p>
                L’IA legge {teaching.length === 1 ? 'il materiale' : 'i ' + teaching.length + ' materiali'},
                riunisce gli argomenti per lezione e distribuisce le lezioni più lunghe su più sessioni. Puoi
                modificare la proposta prima di confermare.
              </p>
              <button className="primary" disabled={busy} onClick={() => void skeleton(false)}>
                <Sparkles size={17} />
                Proponi i moduli
              </button>
            </>
          )}
        </section>
        {settings && <PathSettings {...{ actions, path, act, close: () => setSettings(false) }} />}
      </div>
    )

  return (
    <div lang="it">
      {title}
      {status}
      {!path.consent && (
        <div className={'warning ' + styles.notice}>
          <span>L’invio a OpenAI è sospeso: puoi studiare, ma non generare moduli o farti correggere.</span>
          <button className="link" onClick={() => void act({ action: 'consent', value: true })}>
            Autorizza di nuovo
          </button>
        </div>
      )}
      {unassigned.length > 0 && !editing && (
        <div className={'warning ' + styles.notice}>
          <div>
            <strong>
              {unassigned.length === 1
                ? '1 pagina senza obiettivi'
                : unassigned.length + ' pagine senza obiettivi'}
            </strong>
            <small>
              Controlla se contengono materiale d’esame. Puoi integrare solo queste pagine senza rigenerare il
              resto.
            </small>
            <References actions={actions} refs={unassigned} />
          </div>
          <button
            className="secondary"
            disabled={busy || !path.consent || !actions.ai}
            onClick={() => void skeleton(true, true)}
          >
            Integra pagine mancanti
          </button>
        </div>
      )}
      {draft && !editing && (
        <div className={'inset ' + styles.notice}>
          <span>
            <strong>Controlla la proposta</strong>
            <small>
              Controlla le lezioni, gli obiettivi e le pagine escluse.{' '}
              {course.guided
                ? 'Confermando aggiungi i nuovi argomenti al corso.'
                : 'Confermando sostituisci gli argomenti attuali del corso. Le risposte già date restano nello storico' +
                  (book.session ? ' e la sessione in corso viene chiusa.' : '.')}
            </small>
          </span>
          <button className="primary" disabled={busy} onClick={() => confirmPath(path)}>
            <Check size={17} />
            Conferma il percorso
          </button>
        </div>
      )}
      {!draft && fresh.length > 0 && (
        <div className={'inset ' + styles.notice}>
          <span>
            <strong>Nuovo materiale</strong>
            <small>{fresh.map((s) => s.name).join(', ')}</small>
          </span>
          <button
            className="secondary"
            disabled={busy || !path.consent || !actions.ai}
            onClick={() => void skeleton(true)}
          >
            Aggiungi al percorso
          </button>
        </div>
      )}
      <UndoScope actions={actions} contents={data.contents} />
      {!draft && !editing && repairs.length > 0 && (
        <div className={'inset ' + styles.notice}>
          <span>
            <strong>
              Verifiche da aggiornare · {repairs.length === 1 ? '1 modulo' : repairs.length + ' moduli'}
            </strong>
            <small>
              ChatGPT prepara solo le domande e i test mancanti per il livello scelto. Le letture e le
              risposte salvate restano invariate.
            </small>
          </span>
          <button
            className="primary"
            disabled={busy || !path.consent || !actions.ai || actions.saveStatus !== 'saved'}
            onClick={() => repair(repairs)}
          >
            <Sparkles size={17} /> Genera verifiche mancanti
          </button>
        </div>
      )}
      <Recaps actions={actions} data={data} />
      {!draft && !editing && (
        <NextCard
          actions={actions}
          data={data}
          open={(m) => {
            const target = document.getElementById('module-' + m.id)
            const lecture = target?.closest('details')
            if (lecture) lecture.open = true
            target?.scrollIntoView({ block: 'center' })
          }}
        />
      )}
      {!draft && (
        <ReviewCard
          actions={actions}
          contents={data.contents}
          start={start}
          replenish={
            busy || !path.consent || !actions.ai
              ? undefined
              : (replenish) => {
                  const module = path.modules.find((m) =>
                    m.parts.some((p) => p.objectives.some((o) => o.id === replenish)),
                  )
                  if (module) void act({ action: 'generate', module: module.id, replenish })
                }
          }
        />
      )}
      <div className="spread wrap">
        <h2>Lezioni</h2>
        {editing ? (
          <div className="row">
            <button className="link" onClick={() => setEditing(undefined)}>
              Annulla
            </button>
            <button
              className="primary"
              disabled={!editing.length || editing.some((m) => !m.title.trim() || !m.lecture.trim())}
              onClick={() => void saveEdit()}
            >
              Salva
            </button>
          </div>
        ) : (
          <div className="row wrap">
            <Priorities actions={actions} contents={data.contents} path={path} busy={busy} />
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                editingBase.current = outlineKey(path)
                setEditing(
                  lectures.flatMap((l) =>
                    l.sections.map(({ id, title }) => ({ id, title, lecture: l.title })),
                  ),
                )
              }}
            >
              <Pencil size={16} />
              Modifica
            </button>
            {!draft && Object.keys(contents).length > 0 && (
              <button className="link" onClick={() => setDownloading({})}>
                <Download size={16} />
                Scarica PDF
              </button>
            )}
          </div>
        )}
      </div>
      {editing ? (
        <div className={styles.modules}>
          <p className="small">
            I moduli consecutivi con lo stesso nome di lezione vengono riuniti. Assegna un nome diverso per
            separarli. Le parti già generate e i progressi restano disponibili.
          </p>
          {editing.map((m, i) => (
            <div key={m.id} className={'panel ' + styles.editRow}>
              <div className={styles.editNames}>
                <label>
                  Lezione
                  <input
                    aria-label={'Lezione del modulo ' + (i + 1)}
                    value={m.lecture}
                    maxLength={140}
                    onChange={(e) =>
                      setEditing(editing.map((o) => (o === m ? { ...m, lecture: e.target.value } : o)))
                    }
                  />
                </label>
                {i > 0 && editing[i - 1].lecture !== m.lecture && (
                  <button
                    className="link"
                    onClick={() =>
                      setEditing(
                        editing.map((o) => (o === m ? { ...m, lecture: editing[i - 1].lecture } : o)),
                      )
                    }
                  >
                    Unisci alla lezione precedente
                  </button>
                )}
                <label>
                  Modulo {i + 1}
                  <input
                    aria-label={'Titolo del modulo ' + (i + 1)}
                    maxLength={140}
                    value={m.title}
                    onChange={(e) =>
                      setEditing(editing.map((o) => (o === m ? { ...m, title: e.target.value } : o)))
                    }
                  />
                </label>
              </div>
              <button
                className="icon"
                aria-label={'Sposta su ' + m.title}
                disabled={!i}
                onClick={() => setEditing(move(editing, i, -1))}
              >
                <ArrowUp size={18} />
              </button>
              <button
                className="icon"
                aria-label={'Sposta giù ' + m.title}
                disabled={i === editing.length - 1}
                onClick={() => setEditing(move(editing, i, 1))}
              >
                <ArrowDown size={18} />
              </button>
              <button
                className="icon dangerText"
                aria-label={'Elimina ' + m.title}
                disabled={editing.length === 1}
                onClick={() => {
                  const generated = path.modules.find((o) => o.id === m.id)?.parts.some((p) => contents[p.id])
                  if (!generated || confirm('Eliminare anche la lezione e gli esercizi di questo modulo?'))
                    setEditing(editing.filter((o) => o !== m))
                }}
              >
                <Trash2 size={18} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.modules}>
          {lectures.map(({ title, sections }, i) => {
            const cards = sections.map((m, index) => {
              const ready = m.parts.filter((p) => contents[p.id])
              const needs = ready.map((p) => practiceNeeds(contents[p.id], p.id === m.parts[0].id))
              const canAddTests = ready.length === m.parts.length && needs.some((n) => n.test || n.inline)
              const job = jobs.find((j) => j.module === m.id)
              const pending = drawing.includes(m.id)
              const failure = !job && !pending && jobErrors.find((e) => e.module === m.id)?.message
              return (
                <section
                  id={'module-' + m.id}
                  key={m.id}
                  className={'panel ' + styles.module}
                  aria-label={m.title}
                >
                  <div>
                    <div className="eyebrow">
                      {sections.length === 1
                        ? 'Lezione ' + (i + 1) + (title !== m.title ? ' · ' + title : '')
                        : 'Modulo ' + (index + 1) + ' di ' + sections.length}
                      {' · '}
                      {m.parts.length === 1 ? '1 parte' : '2 parti'}
                    </div>
                    <h3>{m.title}</h3>
                    <p className="small">{m.goal}</p>
                    {m.generation && (
                      <small>Esercizi in {m.generation.lang === 'en' ? 'inglese' : 'italiano'}</small>
                    )}
                  </div>
                  <div className={styles.parts}>
                    {m.parts.map((p) => {
                      const progress = partProgress(p.id, contents, course)
                      const missing = missingObjectives(course, p, contents).length > 0
                      const complete = progress.complete && !missing
                      const reviewDay = partReviewDay(p, course, today)
                      const state = reviewDay ? 'review' : complete ? 'complete' : undefined
                      const canStudy = contents[p.id] && !draft
                      return (
                        <div
                          key={p.id}
                          className={styles.part}
                          data-state={state}
                          role="group"
                          aria-label={p.title}
                        >
                          <h4>{p.title}</h4>
                          <div className={styles.meta}>
                            {contents[p.id] && (
                              <small className={styles.progress}>
                                {reviewDay ? <RefreshCw size={14} /> : complete && <Check size={15} />}
                                {missing
                                  ? 'Verifica in attesa'
                                  : complete
                                    ? 'Completata'
                                    : progress.done
                                      ? progress.done + ' di ' + progress.total + ' esercizi'
                                      : progress.total === 1
                                        ? 'Pronta · 1 esercizio'
                                        : 'Pronta · ' + progress.total + ' esercizi'}
                                {reviewDay && ' · Da ripassare ' + dayName(reviewDay, today)}
                              </small>
                            )}
                            {canStudy && !progress.done && (
                              <small className={styles.duration}>
                                <Clock3 size={14} />
                                {estimatePlan(buildPlan([p.id], partMinutes, contents, course.attempts))} min
                              </small>
                            )}
                            <Depth actions={actions} contents={data.contents} part={p} />
                          </div>
                          {canStudy && (
                            <button
                              className={'secondary ' + styles.study}
                              aria-label={(progress.done ? 'Rifai ' : 'Studia ') + p.title}
                              onClick={() => start(newPlace('study', [p.id]))}
                            >
                              {progress.done ? 'Rifai' : 'Studia'}
                              <ArrowRight size={16} />
                            </button>
                          )}
                          <ul className={styles.objectives} aria-label="Obiettivi">
                            {p.objectives.map((o) => (
                              <li key={o.id}>
                                <Depth
                                  actions={actions}
                                  contents={data.contents}
                                  part={p}
                                  objective={o}
                                  busy={!!job || !path.consent || !actions.ai || draft}
                                  replace={(replace) =>
                                    void act({ action: 'generate', module: m.id, replace })
                                  }
                                />
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
                    })}
                  </div>
                  {failure && (
                    <p role="alert" className="small">
                      {failure}
                    </p>
                  )}
                  {!draft && canAddTests && (
                    <p className="small muted">
                      Le nuove domande contano per il completamento. Le risposte precedenti restano nello
                      storico.
                    </p>
                  )}
                  {!draft && (
                    <div className="row wrap">
                      {canAddTests && (
                        <button
                          className="secondary"
                          disabled={
                            !!job ||
                            !!outline ||
                            !path.consent ||
                            !actions.ai ||
                            actions.saveStatus !== 'saved'
                          }
                          onClick={() => void act({ action: 'generate', module: m.id, addTests: true })}
                        >
                          <Sparkles size={17} />
                          {needs.some((n) => n.test)
                            ? 'Aggiungi test da 10 domande'
                            : 'Aggiungi domanda lampo'}
                        </button>
                      )}
                      {!m.generation && ready.length < m.parts.length && (
                        <label className="small">
                          Lingua degli esercizi
                          <select
                            value={path.lang}
                            disabled={pending || !!job}
                            onChange={(ev) => {
                              const lang = ev.target.value as StudyPath['lang']
                              setData((d) => d && { ...d, path: { ...d.path, lang } })
                              void act({ action: 'settings', lang })
                            }}
                          >
                            <option value="it">Italiano</option>
                            <option value="en">English</option>
                          </select>
                        </label>
                      )}
                      {ready.length < m.parts.length && (
                        <button
                          className="primary"
                          disabled={
                            !!job ||
                            pending ||
                            !!outline ||
                            !path.consent ||
                            !actions.ai ||
                            actions.saveStatus !== 'saved'
                          }
                          onClick={() => generate(m)}
                        >
                          <Sparkles size={17} />
                          {job?.queued
                            ? 'In coda'
                            : job || pending
                              ? 'In preparazione…'
                              : ready.length
                                ? 'Completa il modulo'
                                : 'Genera il modulo'}
                        </button>
                      )}
                      {job?.queued && (
                        <button
                          className="link"
                          aria-label={'Togli dalla coda ' + m.title}
                          onClick={() => void act({ action: 'dequeue', module: m.id })}
                        >
                          Togli dalla coda
                        </button>
                      )}
                      {job && !job.queued && <span className="small">{job.label}…</span>}
                      {ready.length === 2 && (
                        <button
                          className="link"
                          onClick={() =>
                            start(
                              newPlace(
                                'study',
                                m.parts.map((p) => p.id),
                              ),
                            )
                          }
                        >
                          <Clock3 size={16} />
                          Modulo intero · 90 min con 10 min di pausa facoltativa
                        </button>
                      )}
                      {ready.length > 0 && (
                        <button
                          className="link"
                          aria-label={'Scarica il PDF di ' + m.title}
                          onClick={() => setDownloading({ module: m.id })}
                        >
                          <Download size={16} />
                          PDF
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )
            })
            if (sections.length === 1) return cards[0]
            const parts = sections.flatMap((m) => m.parts)
            const complete = parts.filter(
              (p) =>
                partProgress(p.id, contents, course).complete &&
                !missingObjectives(course, p, contents).length,
            ).length
            return (
              <details key={sections[0].id} className={styles.lecture} open={lectures.length === 1}>
                <summary className="chapter">
                  <strong>
                    {i + 1}. {title}
                  </strong>
                  <small>
                    {sections.length} moduli · {parts.flatMap((p) => p.objectives).length} obiettivi ·{' '}
                    {complete} di {parts.length} parti completate
                  </small>
                </summary>
                <div className={styles.modules}>{cards}</div>
              </details>
            )
          })}
        </div>
      )}

      {skipped.length > 0 && (
        <details className={styles.skipped}>
          <summary>Pagine lasciate fuori · {skipped.reduce((sum, s) => sum + s.refs.length, 0)}</summary>
          <div className="stack">
            {skipped.map((s, i) => (
              <div key={i}>
                <p className="small">{s.reason}</p>
                <References actions={actions} refs={s.refs} />
              </div>
            ))}
          </div>
        </details>
      )}
      {downloading && (
        <DownloadLessons
          actions={actions}
          lectures={lectures}
          contents={contents}
          initial={downloading.module}
          close={() => setDownloading(undefined)}
        />
      )}
      {settings && (
        <PathSettings
          {...{ actions, path, act, close: () => setSettings(false) }}
          restart={busy ? undefined : () => void skeleton(false)}
        />
      )}
    </div>
  )
}

const roles: Record<Role, string> = {
  teach: 'Moduli, lezioni e chiarimenti',
  exercises: 'Domande ed esercizi',
  grade: 'Correzione delle risposte',
  english: 'Correzione inglese',
  selection: 'Domande sulla selezione',
}
const effortNames: Record<Effort, string> = {
  low: 'Basso',
  medium: 'Medio',
  high: 'Alto',
  xhigh: 'Molto alto',
  max: 'Massimo',
}
function PathSettings({
  actions,
  path,
  act,
  close,
  restart,
}: {
  actions: Actions
  path: StudyPath
  act: (body: Record<string, unknown>) => Promise<unknown>
  close: () => void
  restart?: () => void
}) {
  const [models, setModels] = useState<{ slug: string; name: string; efforts: Effort[] }[]>()
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (actions.ai)
      request('path', { action: 'models' })
        .then(setModels)
        .catch((e) => setProblem(message(e)))
  }, [actions.ai])
  return (
    <Modal title="Impostazioni IA" close={close}>
      <div className="stack" lang="it">
        {(Object.keys(roles) as Role[]).map((role) => {
          // An unavailable model falls back to the first one, as it does on the server.
          const model = models?.find((m) => m.slug === path.models[role])
          const levels = (model ?? models?.[0])?.efforts ?? []
          const effort = path.efforts[role]
          return (
            <fieldset key={role} className={styles.role}>
              <legend>{roles[role]}</legend>
              {models?.length && path.models[role] && !model ? (
                <p role="status" className="warning">
                  Modello non disponibile. Ora usi {models[0].name}.
                </p>
              ) : null}
              {role === 'english' && models?.length ? (
                <small>
                  Modello in uso · {(model ?? models[0]).name}
                  {(model ?? models[0]).slug ===
                    (models.find((m) => m.slug === path.models.grade) ?? models[0]).slug &&
                    ' · Uguale al correttore dei contenuti'}
                </small>
              ) : null}
              <label>
                Modello
                <select
                  disabled={!models}
                  value={model?.slug ?? ''}
                  onChange={(e) =>
                    void act({
                      action: 'settings',
                      models: { [role]: e.target.value || null },
                    })
                  }
                >
                  <option value="">Predefinito{models?.[0] ? ' · ' + models[0].name : ''}</option>
                  {models?.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Ragionamento
                <select
                  disabled={!levels.length}
                  value={effort && levels.includes(effort) ? effort : ''}
                  onChange={(e) =>
                    void act({
                      action: 'settings',
                      efforts: { [role]: e.target.value || null },
                    })
                  }
                >
                  <option value="">Predefinito</option>
                  {levels.map((level) => (
                    <option key={level} value={level}>
                      {effortNames[level]}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          )
        })}
        <p className="small">
          Un ragionamento più alto può migliorare il risultato, ma richiede più tempo e consuma di più il
          piano ChatGPT.
        </p>
        {problem && <p role="alert">{problem}</p>}
        <hr />
        {path.consent && (
          <div className="spread wrap">
            <span className="small">
              Invio a OpenAI autorizzato il {new Date(path.consent).toLocaleDateString('it-IT')}
            </span>
            <button className="link dangerText" onClick={() => void act({ action: 'consent', value: false })}>
              Revoca
            </button>
          </div>
        )}
        {restart && path.consent && (
          <button
            className="link dangerText"
            onClick={() => {
              if (
                confirm(
                  'Rifare il percorso da capo? Le lezioni e gli esercizi già generati verranno eliminati. Le tue risposte restano nello storico.',
                )
              ) {
                close()
                restart()
              }
            }}
          >
            Rifai il percorso da capo
          </button>
        )}
      </div>
    </Modal>
  )
}
