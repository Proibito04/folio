import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, Pause } from 'lucide-react'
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
  const [activity] = useState(() => new AbortController())
  const initialSeconds = useRef(place.seconds)
  const stepStarted = place.stepStarted ?? initialSeconds.current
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

  // PathPage only mounts this player while active. Snapshot the visible time
  // between ten-second saves on pause, step changes and completion.
  const visibleSince = useRef<number | null>(null)
  const elapsed = () =>
    visibleSince.current === null
      ? latest.current.place!.seconds
      : Math.max(latest.current.place!.seconds, Math.floor((Date.now() - visibleSince.current) / 1000))
  const patch = (change: Partial<Place>) => {
    const current = latest.current.place
    if (current && !activity.signal.aborted) update({ place: { ...current, seconds: elapsed(), ...change } })
  }
  useEffect(() => {
    function visibility() {
      if (visibleSince.current !== null) patch({})
      visibleSince.current = document.hidden ? null : Date.now() - latest.current.place!.seconds * 1000
    }
    visibility()
    const timer = setInterval(() => {
      if (!document.hidden) patch({})
    }, 10000)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [place.id, update, activity])
  useEffect(() => {
    window.scrollTo({ top: 0 })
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
    if (!place || activity.signal.aborted) return
    const inputs = { ...place.inputs }
    delete inputs[e.id]
    const attempt: Attempt = {
      ...value,
      id: crypto.randomUUID(),
      sessionId: place.id,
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
      place: { ...place, seconds: elapsed(), inputs, draft: undefined },
    })
  }
  const card = (e: Exercise) => (
    <ExerciseCard
      key={e.id}
      exercise={e}
      book={book.id}
      signal={activity.signal}
      elapsed={elapsed}
      stepStarted={stepStarted}
      attempt={attemptFor(e.id)}
      online={actions.ai}
      consent={!!path.consent}
      lang={path.lang}
      setLang={(lang: Lang) => {
        setPath({ lang })
        void request('path', { action: 'settings', book: book.id, lang }).catch(() => {})
      }}
      input={step.kind === 'read' ? place.inputs?.[e.id] : { ...place.inputs?.[e.id], draft: place.draft }}
      edit={(change) => {
        // A reading can have several independent checks. Keep the existing
        // top-level written draft for a single exercise or review step.
        const { draft = place.draft, ...controls } = change
        const input = { ...place.inputs?.[e.id], ...(step.kind === 'read' ? change : controls) }
        patch({ draft: step.kind === 'read' ? undefined : draft, inputs: { ...place.inputs, [e.id]: input } })
      }}
      consulted={!!place.consulted}
      answered={(value) => record(e, value)}
    />
  )
  const sources = (refs: Ref[]) => (
    <References
      actions={{
        ...actions,
        source: (ref) => {
          if (step.kind === 'exercise' && !attemptFor(step.exercise.id)) patch({ consulted: true })
          actions.source(ref)
        },
      }}
      refs={refs}
    />
  )
  function interrupt(exit: boolean) {
    if (activity.signal.aborted) return
    activity.abort()
    update({ place: { ...place, paused: true, seconds: elapsed(), stepStarted } })
    if (exit) actions.go('Today')
  }
  function moveTo(step: number) {
    patch({ step, stepStarted: elapsed(), draft: undefined, inputs: undefined, consulted: undefined })
  }
  function advance() {
    if (last) {
      const completed = { ...place, seconds: elapsed() }
      update({ place: undefined, studied: (book.studied || 0) + completed.seconds })
      finished(completed)
    } else moveTo(index + 1)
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
        <button className="link" onClick={() => interrupt(true)}>
          <ArrowLeft size={17} />
          Salva ed esci
        </button>
        <span className="row muted small">
          <Clock3 size={16} />
          {clock(place.seconds)}
          {minutes > 0 && ' di circa ' + minutes + ' min'}
        </span>
        <button className="secondary" autoFocus={place.paused === false} onClick={() => interrupt(false)}>
          <Pause size={17} />
          {place.kind === 'review' ? 'Interrompi ripasso' : 'Interrompi lezione'}
        </button>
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
            <button className="link" onClick={() => moveTo(index - 1)}>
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
