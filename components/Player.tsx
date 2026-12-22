import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3 } from 'lucide-react'
import { request, type Actions } from '../lib/client'
import { clock, shift } from '../lib/dates'
import { partMinutes, stepsFor, type Contents, type Lang, type StudyPath, type Step } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { statusFor } from '../lib/planner'
import type { Attempt, Place, Ref } from '../lib/types'
import { References } from './Common'
import { ExerciseCard, verdicts, type Answered } from './Exercise'
import { LessonView } from './Lesson'
import styles from './Path.module.css'

export const dayName = (day: string, today: string) =>
  day <= today
    ? 'oggi'
    : day === shift(today, 1)
      ? 'domani'
      : new Date(day + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })

export function Player({
  actions,
  path,
  contents,
  setPath,
  finished,
}: {
  actions: Actions
  path: StudyPath
  contents: Contents
  setPath: (change: Partial<StudyPath>) => void
  finished: (place: Place) => void
}) {
  const { book, today, update } = actions
  const latest = useRef(book)
  latest.current = book
  const place = book.place!
  const [consulted, setConsulted] = useState(false)
  const all = Object.values(contents).flatMap((c) => c.exercises)
  const steps: Step[] =
    place.kind === 'study'
      ? stepsFor(place.parts, contents)
      : place.exercises.flatMap((id): Step[] => {
          const exercise = all.find((e) => e.id === id)
          return exercise ? [{ kind: 'exercise', exercise }] : []
        })
  const index = Math.min(place.step, steps.length - 1)
  const step = steps[index]
  const last = index === steps.length - 1

  const patch = (change: Partial<Place>) => {
    const current = latest.current.place
    if (current) update({ place: { ...current, ...change } })
  }
  useEffect(() => {
    // Count only the time this page is visible.
    const timer = setInterval(() => {
      const current = latest.current.place
      if (!document.hidden && current) update({ place: { ...current, seconds: current.seconds + 10 } })
    }, 10000)
    return () => clearInterval(timer)
  }, [place.id, update])
  useEffect(() => {
    window.scrollTo({ top: 0 })
    setConsulted(false)
  }, [index])

  if (!step)
    return (
      <div className="panel empty">
        <h2>Contenuto non disponibile</h2>
        <button className="primary" onClick={() => update({ place: undefined })}>
          Torna al percorso
        </button>
      </div>
    )

  const partOf = (id: string) => path.modules.flatMap((m) => m.parts).find((p) => p.id === id)
  const attemptFor = (id: string) =>
    book.course.attempts.findLast((a) => a.sessionId === place.id && a.exerciseId === id)
  function record(e: Exercise, value: Answered) {
    const { course, place } = latest.current
    // Grading can end after the student has left this session.
    const attempt: Attempt = {
      ...value,
      id: crypto.randomUUID(),
      sessionId: place?.id ?? 'percorso',
      exerciseId: e.id,
      objectiveId: e.objectiveId,
      day: today,
      skill: e.skill,
      question: value.review?.lang === 'en' && 'questionEn' in e ? e.questionEn : e.question,
      refs: e.refs,
      variation:
        course.attempts.some((a) => a.objectiveId === e.objectiveId) &&
        !course.attempts.some((a) => a.exerciseId === e.id),
    }
    update({
      course: { ...course, attempts: [...course.attempts, attempt] },
      ...(place && !e.quick ? { place: { ...place, draft: undefined } } : {}),
    })
  }
  const card = (e: Exercise) => (
    <ExerciseCard
      key={e.id}
      exercise={e}
      book={book.id}
      attempt={attemptFor(e.id)}
      online={actions.ai}
      consent={!!path.consent}
      lang={path.lang}
      setLang={(lang: Lang) => {
        setPath({ lang })
        void request('path', { action: 'settings', book: book.id, lang }).catch(() => {})
      }}
      draft={place.draft ?? ''}
      setDraft={(draft) => patch({ draft })}
      consulted={consulted}
      answered={(value) => record(e, value)}
    />
  )
  const sources = (refs: Ref[]) => (
    <References
      actions={{
        ...actions,
        source: (ref) => {
          if (step.kind === 'exercise' && !attemptFor(step.exercise.id)) setConsulted(true)
          actions.source(ref)
        },
      }}
      refs={refs}
    />
  )
  function advance() {
    if (last) {
      const { place, studied } = latest.current
      update({ place: undefined, studied: (studied || 0) + (place?.seconds ?? 0) })
      finished(place!)
    } else patch({ step: index + 1, draft: undefined })
  }

  const next = steps[index + 1]
  const part = step.kind === 'read' ? partOf(step.part) : undefined
  const objective =
    step.kind === 'exercise'
      ? book.course.objectives.find((o) => o.id === step.exercise.objectiveId)
      : undefined
  const minutes = place.kind === 'study' ? place.parts.length * partMinutes : 0
  return (
    <div className={styles.player} lang="it">
      <div className="spread wrap">
        <button className="link" onClick={() => actions.go('Today')}>
          <ArrowLeft size={17} />
          Salva ed esci
        </button>
        <span className="row muted small">
          <Clock3 size={16} />
          {clock(place.seconds)}
          {minutes > 0 && ' di circa ' + minutes + ' min'}
        </span>
      </div>
      <div className="steps">
        {steps.map((s, i) => (
          <span key={i} className={i <= index ? 'on' : ''} data-read={s.kind === 'read' || undefined} />
        ))}
      </div>
      <article className={'panel ' + styles.sheet} key={index}>
        {step.kind === 'read' ? (
          <>
            <div className="eyebrow">Lettura · circa 15 min</div>
            <h1>{part?.title}</h1>
            <LessonView
              lesson={contents[step.part].lesson}
              id={'l-' + step.part}
              check={(slot) => {
                const exercise = contents[step.part].exercises.find((e) => e.id === slot.id)
                return exercise && card(exercise)
              }}
            />
            {sources(uniqueRefs(part?.objectives.flatMap((o) => o.refs) ?? []))}
          </>
        ) : (
          <>
            {objective && <p className="small">{objective.title}</p>}
            {card(step.exercise)}
            {sources(step.exercise.refs)}
          </>
        )}
        <hr />
        <div className="spread wrap">
          {index > 0 ? (
            <button className="link" onClick={() => patch({ step: index - 1, draft: undefined })}>
              <ArrowLeft size={16} />
              Indietro
            </button>
          ) : (
            <span />
          )}
          <button
            className={step.kind === 'exercise' && !attemptFor(step.exercise.id) ? 'secondary' : 'primary'}
            onClick={advance}
          >
            {step.kind === 'exercise' && !attemptFor(step.exercise.id)
              ? last
                ? 'Salta e termina'
                : 'Salta'
              : last
                ? 'Termina'
                : step.kind === 'read'
                  ? next.kind === 'read'
                    ? 'Leggi la parte successiva'
                    : 'Passa agli esercizi'
                  : 'Avanti'}
            <ArrowRight size={17} />
          </button>
        </div>
      </article>
    </div>
  )
}

function uniqueRefs(refs: Ref[]) {
  return refs.filter((r, i) => refs.findIndex((o) => o.sourceId === r.sourceId && o.page === r.page) === i)
}

export function Finished({ actions, place, close }: { actions: Actions; place: Place; close: () => void }) {
  const { book, today } = actions
  const attempts = book.course.attempts.filter((a) => a.sessionId === place.id)
  // One exercise counts once, with its final result.
  const finals = [...new Map(attempts.map((a) => [a.exerciseId, a])).values()]
  const count = (result: Attempt['result']) => finals.filter((a) => a.result === result).length
  const objectives = book.course.objectives.filter((o) => attempts.some((a) => a.objectiveId === o.id))
  return (
    <section className="panel studyBox center stack" lang="it">
      <div className="largeIcon">
        <CheckCircle2 size={30} />
      </div>
      <h1>{place.kind === 'review' ? 'Ripasso completato' : 'Sessione completata'}</h1>
      <p>
        {clock(place.seconds)} di studio
        {finals.length > 0 &&
          ' · ' +
            count('correct') +
            ' giuste, ' +
            count('partial') +
            ' parziali, ' +
            count('incorrect') +
            ' sbagliate'}
      </p>
      <div className="stack">
        {objectives.map((o) => {
          const status = statusFor(book.course, o.id, today)
          return (
            <div key={o.id} className={'inset ' + styles.outcome}>
              <div className="spread">
                <strong>{o.title}</strong>
                <span className="small">Ripasso {dayName(status.due, today)}</span>
              </div>
              {status.weakest && (
                <small>
                  {verdicts[status.weakest.result]}
                  {status.sure ? ', ma eri molto sicuro' : ''} · {status.weakest.gap}
                </small>
              )}
            </div>
          )
        })}
      </div>
      <button className="primary" onClick={close}>
        Torna al percorso
      </button>
    </section>
  )
}
