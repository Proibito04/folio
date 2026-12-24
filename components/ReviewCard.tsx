import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Actions } from '../lib/client'
import { dueObjectives, type Contents } from '../lib/path'
import { statusFor } from '../lib/planner'
import { canVerify, planReview, quickPlace, quickUsed, reviewPlace } from '../lib/review'
import { compatible } from '../lib/scope'
import type { Place } from '../lib/types'
import styles from './ReviewCard.module.css'

interface ReviewProps {
  actions: Actions
  contents: Contents
  start: (place: Place) => void
  replenish?: (objectiveId: string) => void
}

export function ReviewCard({ actions, contents, start, replenish }: ReviewProps) {
  const { book, today } = actions
  const { course } = book
  const [minutes, setMinutes] = useState(5)
  const [more, setMore] = useState(false)
  const due = dueObjectives(course, today)
  const later =
    course.examDate && today < course.examDate
      ? course.objectives.filter(
          (o) =>
            o.guided &&
            statusFor(course, o.id, today).due > course.examDate &&
            planReview(course, contents, today, 5, { objectiveId: o.id, early: true }).length,
        )
      : []
  if ((!due.length && !later.length) || book.place) return null
  const plan = planReview(course, contents, today, minutes)
  const fit = new Set(plan.map((s) => s.objectiveId))
  const begin = (place?: Place) => {
    if (place) start(place)
  }
  const busy = actions.saveStatus !== 'saved'
  const pool = Object.values(contents).flatMap((c) => c.exercises)
  return (
    <section className={'panel ' + styles.card} aria-label="Ripasso">
      <div className="spread wrap">
        <div>
          <h2>Ripasso</h2>
          {!!due.length && (
            <p className="small" role="status">
              {due.length} {due.length === 1 ? 'argomento' : 'argomenti'} in scadenza · {fit.size} in circa{' '}
              {minutes} minuti
            </p>
          )}
        </div>
        {!!due.length && (
          <div className="row wrap">
            <div className={styles.budget} role="group" aria-label="Durata indicativa del ripasso">
              {[5, 10, 15].map((n) => (
                <button
                  key={n}
                  aria-pressed={minutes === n}
                  aria-label={n + ' minuti'}
                  onClick={() => setMinutes(n)}
                >
                  {n}
                </button>
              ))}
            </div>
            <button
              className="primary"
              disabled={!plan.length || busy}
              onClick={() => begin(reviewPlace(course, contents, today, minutes))}
            >
              Ripassa · {minutes} min <RefreshCw size={16} />
            </button>
          </div>
        )}
      </div>
      {!plan.length && !!due.length && (
        <p className="small">
          Nessuna domanda adatta a questa durata. Puoi scegliere un ripasso più lungo o tornare alla lezione.
        </p>
      )}
      {due.slice(0, more ? undefined : 4).map(({ objective, status }) => {
        const id = objective.id
        const used = quickUsed(course, today, id)
        const verify = canVerify(course, contents, today, id)
        const exhausted =
          replenish &&
          !pool.some(
            (e) =>
              e.objectiveId === id &&
              e.purpose === 'reserve' &&
              e.skill === status.nextSkill &&
              compatible(course, e) &&
              !course.attempts.some((a) => a.exerciseId === e.id),
          )
        return (
          <div key={id} role="group" aria-label={objective.title} className={'spread wrap ' + styles.topic}>
            <div>
              <strong>{objective.title}</strong>
              <small>
                {status.due < today ? 'In ritardo' : 'Oggi'} ·{' '}
                {status.nextSkill === 'apply' ? 'Applicazione' : 'Spiegazione'}
                {!fit.has(id) && ' · Fuori da questo ripasso'}
              </small>
            </div>
            <div>
              {verify ? (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => begin(quickPlace(course, contents, today, id))}
                >
                  Già ripassato?
                </button>
              ) : (
                <small>
                  {used ? 'Verifica già usata oggi.' : 'Verifica breve non disponibile.'} Prova il ripasso.
                </small>
              )}
              {exhausted && (
                <button className={'link ' + styles.extra} disabled={busy} onClick={() => replenish(id)}>
                  Richiedi una variante
                </button>
              )}
            </div>
          </div>
        )
      })}
      {due.length > 4 && (
        <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Mostra meno' : 'Altri ' + (due.length - 4) + ' argomenti'}
        </button>
      )}
      {later.map((o) => (
        <div key={o.id} className={'spread wrap ' + styles.topic}>
          <div>
            <strong>{o.title}</strong>
            <small>Prossima scadenza dopo l’esame.</small>
          </div>
          <button
            className="link"
            disabled={busy}
            onClick={() => begin(reviewPlace(course, contents, today, 5, { objectiveId: o.id, early: true }))}
          >
            Anticipa · circa 5 min
          </button>
        </div>
      ))}
    </section>
  )
}
