import { correctEnglish, pending, storeEnglish, subscribe } from '../lib/correction'
import { reviewForAttempt } from '../lib/english'
import type { Actions } from '../lib/client'
import type { Attempt } from '../lib/types'
import { useSyncExternalStore, useState } from 'react'
import { Languages } from 'lucide-react'
import type { Course, Review } from '../lib/types'
import { Modal } from './Common'
import styles from './Path.module.css'

type English = NonNullable<Review['english']>
const clarity = {
  clear: 'Chiaro ed efficace',
  understandable: 'Si capisce, ma si può migliorare',
  unclear: 'In alcuni punti non si capisce',
}

function Corrections({ english }: { english: English }) {
  return english.corrections.map((c, i) => (
    <div key={i} className={styles.correction}>
      <span lang="en">
        <s>{c.original}</s> → <strong>{c.better}</strong>
      </span>
      <small>{c.why}</small>
    </div>
  ))
}

export function EnglishFeedback({ english }: { english: English }) {
  const hasCorrections = english.corrections.length > 0
  return (
    <div className={styles.english} lang="it">
      <strong>Il tuo inglese · {clarity[english.clarity]}</strong>
      <small>
        Non influisce sul giudizio dei contenuti.
        {hasCorrections ? ' Correzioni salvate in «Errori di inglese».' : ' Nessuna correzione da segnalare.'}
      </small>
      <Corrections english={english} />
      {hasCorrections && (
        <details>
          <summary>La tua risposta con le correzioni</summary>
          <p className="prose" lang="en">
            {english.improved}
          </p>
        </details>
      )}
    </div>
  )
}

export function EnglishMistakes({ course }: { course: Course }) {
  const [open, setOpen] = useState(false)
  // Keep the original attempt as the only copy, including answers before a retry.
  const entries = course.attempts.flatMap((attempt) => {
    const english = reviewForAttempt(attempt)?.english
    return english?.corrections.length ? [{ attempt, english }] : []
  })
  if (!entries.length) return null
  const count = entries.reduce((sum, entry) => sum + entry.english.corrections.length, 0)
  return (
    <>
      <button className="link" onClick={() => setOpen(true)}>
        <Languages size={17} />
        Errori di inglese · {count}
      </button>
      {open && (
        <Modal title="Errori di inglese" close={() => setOpen(false)}>
          <div className="stack" lang="it">
            {entries.reverse().map(({ attempt, english }) => (
              <section key={attempt.id} className={styles.english}>
                <div className="spread wrap">
                  <strong>
                    {course.objectives.find((o) => o.id === attempt.objectiveId)?.title || course.name}
                  </strong>
                  <time className="small" dateTime={attempt.day}>
                    {new Date(attempt.day + 'T12:00:00').toLocaleDateString('it-IT', { dateStyle: 'medium' })}
                  </time>
                </div>
                <Corrections english={english} />
                <details>
                  <summary>Rivedi la risposta</summary>
                  <div className="stack" lang="en">
                    <strong>{attempt.question}</strong>
                    <p className="prose">{attempt.answer}</p>
                    <div>
                      <strong lang="it">Con le correzioni</strong>
                      <p className="prose">{english.improved}</p>
                    </div>
                  </div>
                </details>
              </section>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}

export function LanguageReview({
  attempt,
  actions,
  signal,
  allowed,
}: {
  attempt: Attempt
  actions: Actions
  signal?: AbortSignal
  allowed: boolean
}) {
  const busy = useSyncExternalStore(
    subscribe,
    () => pending(attempt.id),
    () => false,
  )
  const english = reviewForAttempt(attempt)?.english
  if (english) return <EnglishFeedback english={english} />
  if (attempt.review?.lang !== 'en' || !attempt.reasonText || !attempt.exerciseId) return null
  if (busy) return <small role="status">Correzione inglese in corso…</small>
  return (
    <div className="spread wrap">
      <small>Correzione inglese non disponibile.</small>
      <button
        className="link"
        disabled={!allowed}
        onClick={() =>
          void correctEnglish(
            actions.book.id,
            attempt.exerciseId!,
            attempt.id,
            attempt.reasonText!,
            (english) => storeEnglish(actions.update, attempt.id, english),
            signal,
          )
        }
      >
        Riprova solo inglese
      </button>
    </div>
  )
}
