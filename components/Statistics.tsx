import { useMemo, useState } from 'react'
import { ArrowRight, History } from 'lucide-react'
import type { Actions } from '../lib/client'
import { shift } from '../lib/dates'
import { planReview, reviewPlace } from '../lib/review'
import { courseStatistics, requiredProgress, type Score } from '../lib/statistics'
import { NextCard, Recaps, usePath } from './Path'
import styles from './Statistics.module.css'

type Report = ReturnType<typeof courseStatistics>
type Snapshot = ReturnType<typeof usePath>['data']
type Target = Report['progress']['targets'][number]
const skills = { explain: 'Concetti e spiegazione', apply: 'Applicazione' }
const day = (value: string) =>
  new Date(value + 'T12:00:00').toLocaleDateString('it-IT', { dateStyle: 'medium' })
const duration = (seconds: number) =>
  seconds > 0 && seconds < 60 ? '<1 min' : Math.round(seconds / 60) + ' min'
const fraction = (s: Score) => (s.total ? s.correct + ' / ' + s.total : 'Dati insufficienti')

function Recall({
  result,
  period,
  titles,
}: {
  result: Report['delayed']
  period: string
  titles: Map<string, string>
}) {
  return (
    <section className="panel stack">
      <div>
        <h2>Cosa ricordi dopo 3 giorni?</h2>
        <small>{period} · Profondità attuale</small>
      </div>
      <div className={styles.result} aria-live="polite">
        <strong>{fraction(result)}</strong>
        <p>
          Risposte corrette al primo tentativo senza aiuti, su domande nuove ad almeno 3 giorni dall’ultima
          prova della stessa abilità sullo stesso argomento.
        </p>
      </div>
      {!!result.total && (
        <dl className={styles.list}>
          <div>
            <dt>{skills.explain}</dt>
            <dd>{fraction(result.explain)}</dd>
          </div>
          <div>
            <dt>{skills.apply}</dt>
            <dd>{fraction(result.apply)}</dd>
          </div>
        </dl>
      )}
      <p className="small">
        Fuori dal calcolo nel periodo · {result.assisted} con aiuti · {result.repeated}{' '}
        {result.repeated === 1 ? 'ripetizione o nuovo tentativo' : 'ripetizioni o nuovi tentativi'}
      </p>
      {(result.options.immediate.total > 0 || result.options['recall-first'].total > 0) && (
        <details>
          <summary>Prova «Mostra opzioni»</summary>
          <p className="small">
            Solo scelte multiple dei ripassi che rispettano i criteri delle prove a distanza. Argomenti e
            difficoltà possono variare.
          </p>
          <dl className={styles.list}>
            <div>
              <dt>Opzioni subito visibili</dt>
              <dd>{fraction(result.options.immediate)}</dd>
            </div>
            <div>
              <dt>Opzioni su richiesta</dt>
              <dd>{fraction(result.options['recall-first'])}</dd>
            </div>
          </dl>
        </details>
      )}
      {!!result.missed.length && (
        <details>
          <summary>Rivedi le risposte errate o parziali · {result.missed.length}</summary>
          {result.missed.map((a) => (
            <article className={styles.answer} key={a.id}>
              <strong>
                {titles.get(a.objectiveId)} · {skills[a.skill]}
              </strong>
              <small>
                {day(a.day)} · {a.result === 'partial' ? 'Risposta parziale' : 'Risposta errata'}
              </small>
              <p>{a.question}</p>
              <div className="inset prose">{a.answer}</div>
              <p>{a.feedback}</p>
            </article>
          ))}
        </details>
      )}
    </section>
  )
}

function gapMessage(issue: Target['issue']) {
  if (!issue) return 'Abilità da verificare'
  if (issue.result === 'incorrect' && issue.confidence === 3)
    return issue.gap ? 'Eri molto sicuro · ' + issue.gap : 'Eri molto sicuro della risposta errata'
  if (issue.gap) return issue.gap
  if (issue.result === 'incorrect') return 'Risposta errata'
  if (issue.result === 'partial') return 'Risposta parziale'
  return 'Riprova senza aiuti'
}

function Reviews({
  actions,
  progress,
  data,
}: {
  actions: Actions
  progress: Report['progress']
  data: Snapshot
}) {
  const { book, today, start, update, go } = actions
  const [minutes, setMinutes] = useState(5)
  const open = !!(book.place || book.session)
  function review(target: Target) {
    if (open) return
    const { objectiveId, skill } = target
    if (!book.course.guided) {
      start([{ objectiveId, skill, kind: 'review', minutes, reason: skills[skill] }], minutes)
      return
    }
    if (!data) return
    const place = reviewPlace(book.course, data.contents, today, minutes, target)
    if (!place) return
    update((latest) => (!latest.place && !latest.session ? { place } : undefined))
    go('Percorso')
  }
  return (
    <section className="panel stack">
      <div>
        <h2>Ripassi e lacune</h2>
        <small>
          {progress.due} in scadenza oggi · {progress.overdue} in ritardo · {progress.sure}{' '}
          {progress.sure === 1 ? 'argomento' : 'argomenti'} con errori commessi con alta sicurezza
        </small>
      </div>
      {!progress.targets.length ? (
        <p>Nessun ripasso in scadenza o punto da recuperare.</p>
      ) : (
        <>
          {open ? (
            <p>Concludi la sessione aperta prima di iniziare un ripasso.</p>
          ) : (
            <div className="spread wrap">
              <strong>Durata del ripasso</strong>
              <div className="duration" role="group" aria-label="Durata del ripasso">
                {[5, 10, 15].map((m) => (
                  <button key={m} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                    {m} min
                  </button>
                ))}
              </div>
            </div>
          )}
          <ul className={styles.targets}>
            {progress.targets.map((target) => {
              const { objectiveId, title, skill, due, issue, gap } = target
              const unavailable =
                !open &&
                book.course.guided &&
                data &&
                !planReview(book.course, data.contents, today, minutes, { ...target, early: true }).length
              return (
                <li key={objectiveId + ':' + skill}>
                  <div className="spread wrap">
                    <div>
                      <strong>{title}</strong>
                      <small>
                        {skills[skill]} ·{' '}
                        {due < today
                          ? 'In ritardo dal ' + day(due)
                          : due === today
                            ? 'Oggi'
                            : 'Previsto il ' + day(due)}
                      </small>
                      {gap && <p className="small">{gapMessage(issue)}</p>}
                    </div>
                    {!open && (
                      <button
                        className="secondary"
                        disabled={!!book.course.guided && (!data || unavailable)}
                        aria-label={'Ripassa ' + title + ' · ' + skills[skill] + ' · ' + minutes + ' min'}
                        onClick={() => review(target)}
                      >
                        Ripassa <ArrowRight size={16} />
                      </button>
                    )}
                  </div>
                  {unavailable && (
                    <small>
                      Nessuna domanda adatta in {minutes} minuti.{' '}
                      {minutes < 15 && 'Prova un tempo più lungo. '}
                      <button className="link" onClick={() => go('Percorso')}>
                        Verifica gli esercizi nel percorso
                      </button>
                    </small>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

function Progress({
  actions,
  data,
  progress,
}: {
  actions: Actions
  data: Snapshot
  progress: Report['progress']
}) {
  const { book, today } = actions
  const work = useMemo(
    () =>
      data && book.course.guided && data.path.modules.length
        ? requiredProgress(book, today, data.path, data.contents)
        : undefined,
    [book, today, data],
  )
  return (
    <section className="panel stack">
      <h2>Progresso del corso</h2>
      <dl className={styles.list}>
        <div>
          <dt>Obiettivi affrontati</dt>
          <dd>
            {progress.covered} / {progress.total}
          </dd>
        </div>
        <div>
          <dt>Obiettivi confermati</dt>
          <dd>
            {progress.confirmed} / {progress.total}
          </dd>
        </div>
        {work && (
          <>
            <div>
              <dt>Esercizi obbligatori disponibili</dt>
              <dd>
                {work.done} / {work.total}
              </dd>
            </div>
            <div>
              <dt>Riepiloghi da completare</dt>
              <dd>{work.recaps}</dd>
            </div>
          </>
        )}
      </dl>
      {work && data ? (
        <>
          <NextCard actions={actions} data={data} />
          {!!work.recaps && !book.place && !book.session && <Recaps actions={actions} data={data} />}
        </>
      ) : (
        <button
          className="link"
          onClick={book.session || book.place ? actions.resume : () => actions.go('Today')}
        >
          {book.session || book.place ? 'Riprendi la sessione' : 'Vai al piano di oggi'}{' '}
          <ArrowRight size={16} />
        </button>
      )}
    </section>
  )
}

function Time({ time, period }: { time: Report['time']; period: string }) {
  return (
    <section className="panel stack">
      <div>
        <h2>Tempo di studio</h2>
        <small>{period} · Sessioni chiuse, anche interrotte</small>
      </div>
      {time.runs || time.review ? (
        <dl className={styles.list}>
          <div>
            <dt>Lettura attiva</dt>
            <dd>{time.runs ? duration(time.reading) : '—'}</dd>
          </div>
          <div>
            <dt>Pratica sul nuovo materiale</dt>
            <dd>{time.runs ? duration(time.practice) : '—'}</dd>
          </div>
          <div>
            <dt>Ripasso e verifiche rapide</dt>
            <dd>{duration(time.review)}</dd>
          </div>
          <div>
            <dt>Pause previste</dt>
            <dd>{time.runs ? duration(time.breaks) : '—'}</dd>
          </div>
          <div>
            <dt>Tempo trascorso registrato</dt>
            <dd>{time.runs ? duration(time.elapsed) : '—'}</dd>
          </div>
        </dl>
      ) : (
        <p>Durate per fase non disponibili nel periodo.</p>
      )}
      {time.unknown > 0 && (
        <p className="small">Altri {duration(time.unknown)} di attività senza dettaglio per fase.</p>
      )}
      {time.modes.some((m) => m.count > 0) && (
        <>
          <h3>Media per sessione</h3>
          <div className={styles.modes}>
            {time.modes.map((m) => (
              <div key={m.minutes}>
                <strong>
                  {m.minutes} min · {m.count} {m.count === 1 ? 'sessione' : 'sessioni'}
                </strong>
                {m.count ? (
                  <>
                    <small>Attivi · {duration(m.active / m.count)}</small>
                    <small>Trascorsi · {duration(m.elapsed / m.count)}</small>
                    <small>Pausa prevista · {duration(m.breaks / m.count)}</small>
                  </>
                ) : (
                  <small>Nessuna sessione</small>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function Pilot({ sessions, titles }: { sessions: Report['pilot']; titles: Map<string, string> }) {
  const state = { finished: 'Conclusa', expired: 'Tempo scaduto', interrupted: 'Interrotta' }
  return (
    <details className={'panel ' + styles.pilot}>
      <summary>Prova personale · prime 10 sessioni di studio · {sessions.length} / 10</summary>
      <p>
        Confronta sessioni dello stesso formato e argomento, indipendentemente dal periodo selezionato. Poche
        osservazioni non bastano a dimostrare un miglioramento.
      </p>
      {!sessions.length ? (
        <small>Qui vedrai le prime lezioni chiuse con un piano e tempi registrati.</small>
      ) : (
        <>
          <p className="small">
            Le prove successive sono abbinate all’ultima lezione sulla stessa abilità e sullo stesso
            argomento. Dopo una verifica rapida superata, conta il primo risultato valutato in un giorno
            successivo.
          </p>
          <ol className={styles.sessions}>
            {sessions.map(({ run, estimate, objectives, core, recaps, outcomes }, i) => {
              const observed = [...outcomes.values()].filter((item) => item.delayed.total || item.passes)
              return (
                <li key={run.id}>
                  <div>
                    <strong>
                      {i + 1}. {day(run.day)} · {state[run.status]}
                    </strong>
                    <small>{objectives.map((id) => titles.get(id) ?? 'Argomento rimosso').join(' · ')}</small>
                  </div>
                  <div>
                    <strong>
                      {duration(estimate)} previsti · {duration(run.elapsed)} trascorsi
                    </strong>
                    <small>
                      Formato {duration(run.planned)} · {duration(run.seconds)} attivi · Da finire alla
                      chiusura · {core} {core === 1 ? 'esercizio' : 'esercizi'} e {recaps}{' '}
                      {recaps === 1 ? 'riepilogo' : 'riepiloghi'}
                    </small>
                  </div>
                  <div>
                    {!observed.length && (
                      <small>Ancora nessuna prova a distanza o verifica rapida superata.</small>
                    )}
                    {observed.map(({ objectiveId, skill, delayed, passes, checked, errors }) => (
                      <div className={styles.outcome} key={objectiveId + ':' + skill}>
                        <strong>
                          {titles.get(objectiveId)} · {skills[skill]}
                        </strong>
                        <small>Prove a distanza · {fraction(delayed)}</small>
                        <small>Verifiche rapide superate · {passes}</small>
                        {checked > 0 && (
                          <small>
                            Errori o risposte parziali dopo la verifica · {errors} / {checked}
                          </small>
                        )}
                        {passes > checked && <small>Ancora senza riscontro · {passes - checked}</small>}
                      </div>
                    ))}
                  </div>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </details>
  )
}

export function Statistics(actions: Actions) {
  const { book, today } = actions
  const { data, error } = usePath(book.id)
  const [days, setDays] = useState(30)
  const since = days ? shift(today, 1 - days) : ''
  const period = (since ? day(since) : 'Inizio corso') + ' – ' + day(today)
  const report = useMemo(() => courseStatistics(book, today, since), [book, today, since])
  const titles = new Map(book.course.objectives.map((o) => [o.id, o.title]))
  return (
    <div lang="it">
      <div className="pageTitle spread wrap">
        <div>
          <div className="eyebrow">{book.course.name}</div>
          <h1>Statistiche</h1>
        </div>
        <div className="row wrap">
          <select
            aria-label="Periodo per risultati e tempi"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                Ultimi {d} giorni
              </option>
            ))}
            <option value={0}>Dall’inizio del corso</option>
          </select>
          <button className="secondary" onClick={actions.history}>
            <History size={17} /> Storico completo
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={styles.grid}>
        <div className="stack">
          <Recall result={report.delayed} period={period} titles={titles} />
          <Reviews actions={actions} data={data} progress={report.progress} />
        </div>
        <div className="stack">
          <Progress actions={actions} data={data} progress={report.progress} />
          <Time time={report.time} period={period} />
        </div>
        <Pilot sessions={report.pilot} titles={titles} />
      </div>
    </div>
  )
}
