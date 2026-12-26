import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, X } from 'lucide-react'
import { request, type Actions } from '../lib/client'
import { clock, shift, localDay } from '../lib/dates'
import { finishPatch } from '../lib/lesson-clock'
import { choiceQuestion, quickView, selectedText } from '../lib/choices'
import {
  dueObjectives,
  pathObjectives,
  stepsFor,
  type Contents,
  type Lang,
  type StudyPath,
  type Step,
} from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { checkpointPlace, itemIdentity, previouslyHelped, visibleSteps } from '../lib/session'
import { Specific, UndoScope } from './Depth'
import { compatible, effectiveScope, optionalBlocks, reviewEligible } from '../lib/scope'
import { reviewPlace } from '../lib/review'
import { statusFor } from '../lib/planner'
import type { Attempt, Notebook, Place, Ref } from '../lib/types'
import { ConfirmInterrupt, interruptLabel, leaveLesson, References } from './Common'
import { ExerciseCard, verdicts, type Answered } from './Exercise'
import { LessonView } from './Lesson'
import { TheoryDialog } from './Theory'
import { useLessonClock } from './useLessonClock'
import styles from './Path.module.css'

export const dayName = (day: string, today: string) =>
  day <= today
    ? 'oggi'
    : day === shift(today, 1)
      ? 'domani'
      : new Date(day + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })

export type LessonNavigation = {
  step: string
  visit: (step: string, replace?: boolean) => void
}

export function Player({
  actions,
  navigation,
  path,
  contents,
  raw,
  setPath,
  replacement,
  finished,
}: {
  actions: Actions
  navigation: LessonNavigation
  path: StudyPath
  contents: Contents
  raw: Contents
  setPath: (change: Partial<StudyPath>) => void
  replacement: {
    waiting: boolean
    request: (objectiveId: string) => void
    repair?: () => void
    error?: string
  }
  finished: (place: Place) => void
}) {
  const { book, today, update } = actions
  const place = book.place!
  const [activity] = useState(() => new AbortController())
  const [confirming, setConfirming] = useState(false)
  const [theory, setTheory] = useState<{ exercise: Exercise; assisted: boolean }>()
  const initialSeconds = useRef(place.seconds)
  const stepStarted = place.stepStarted ?? initialSeconds.current
  const all = useMemo(
    () =>
      place.kind === 'review'
        ? Object.values(raw)
            .flatMap((c) => c.exercises)
            .filter((e) => reviewEligible(book.course, e))
        : Object.values(contents).flatMap((c) => c.exercises),
    [contents, raw, book.course, place.kind],
  )
  const plan = place.plan && visibleSteps(place.plan)
  const steps: (
    Step | { kind: 'pending' } | { kind: 'oral' } | { kind: 'break'; seconds: number } | undefined
  )[] = plan
    ? plan.map((s) => {
        if (s.phase === 'break') return { kind: 'break', seconds: s.seconds }
        if (s.phase === 'oral') return { kind: 'oral' }
        if (s.phase === 'pending') return { kind: 'pending' }
        if (s.phase === 'read' && s.part && contents[s.part]) return { kind: 'read', part: s.part }
        const exercise = all.find((e) => e.id === s.exerciseId)
        return exercise
          ? { kind: 'exercise', exercise: place.quick ? quickView(exercise) : exercise }
          : undefined
      })
    : place.kind === 'study'
      ? stepsFor(place.parts, contents)
      : place.exercises.flatMap((id): Step[] => {
          const exercise = all.find((e) => e.id === id)
          return exercise ? [{ kind: 'exercise', exercise }] : []
        })
  const index = Math.min(place.step, steps.length - 1)
  const step = steps[index]
  const last = index === steps.length - 1
  const [now, setNow] = useState(Date.now)
  const meta = plan?.[index]
  const resting = step?.kind === 'break'
  const breakUntil = resting ? place.breakUntil : undefined
  const timer = useLessonClock(actions, 'place', !!step && !resting)
  useEffect(() => {
    if (breakUntil === undefined) return
    const tick = () => setNow(Date.now())
    tick()
    const handle = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(handle)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [breakUntil])

  const patch = (change: Partial<Place>) => {
    update(({ place: current }) =>
      current?.id === place.id && !activity.signal.aborted
        ? { place: { ...checkpointPlace(current, timer.read()), ...change } }
        : undefined,
    )
  }
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [index])

  // Use stable IDs so a plan edit cannot redirect an old link to a different exercise.
  const addresses = steps.map((s, i) => {
    if (plan) return encodeURIComponent(plan[i].id)
    if (s?.kind === 'exercise') return encodeURIComponent(s.exercise.id)
    if (s?.kind === 'read') return encodeURIComponent('read:' + s.part)
    return ''
  })
  const currentAddress = addresses[index]
  const lastAddress = useRef<string>(null)
  useLayoutEffect(() => {
    if (!currentAddress) return
    if (currentAddress === navigation.step) {
      lastAddress.current = currentAddress
      return
    }
    const target = addresses.indexOf(navigation.step)
    // Follow a browser move once. If only the plan changed, keep its reconciled step.
    if (navigation.step !== lastAddress.current && target >= 0) moveTo(target, false)
    else navigation.visit(currentAddress, true)
  }, [navigation.step, currentAddress])

  if (resting)
    return (
      <section className="panel studyBox center stack" lang="it">
        <Clock3 size={28} />
        <h1>Parte B pronta</h1>
        <p>Il lavoro della parte A è salvato. Puoi proseguire subito o fare una pausa.</p>
        <button className="primary" onClick={() => moveTo(index + 1)}>
          Inizia la parte B
        </button>
        {breakUntil !== undefined && breakUntil > now && (
          <small>
            Pausa facoltativa · <strong role="timer">{clock(Math.ceil((breakUntil - now) / 1000))}</strong>
          </small>
        )}
        <button className="secondary" onClick={finish}>
          Concludi qui e studia la parte B più tardi
        </button>
        <button
          className="secondary"
          onClick={() => {
            pause(true)
            actions.go('Today')
          }}
        >
          Salva ed esci
        </button>
      </section>
    )
  if (!step)
    return (
      <div className="panel empty">
        <UndoScope actions={actions} contents={raw} />
        <h2>Domanda non disponibile</h2>
        <p>La bozza è conservata. Puoi aspettare una domanda compatibile oppure chiudere la sessione.</p>
        <button className="primary" onClick={() => patch({ paused: true })}>
          Metti in pausa
        </button>
        <button className="link" onClick={interrupt}>
          Chiudi e torna al percorso
        </button>
      </div>
    )

  function partOf(id: string) {
    return path.modules.flatMap((m) => m.parts).find((p) => p.id === id)
  }
  const attemptFor = (id: string) =>
    book.course.attempts.findLast((a) => a.sessionId === place.id && a.exerciseId === id)
  function record(e: Exercise, value: Answered) {
    // Grading can end after the student has left this step or lesson, but not after saving or interrupting it.
    if (activity.signal.aborted) return
    update(({ course, place: current, runs }) => {
      if (
        course.attempts.some((a) => a.id === value.id) ||
        runs?.some((r) => r.id === place.id && r.status === 'interrupted')
      )
        return
      if (
        !compatible(course, e) ||
        effectiveScope(course, e.objectiveId).revision !== effectiveScope(book.course, e.objectiveId).revision
      )
        return
      const previous = course.attempts.findLast((a) => a.sessionId === place.id && a.exerciseId === e.id)
      if (place.quick && (previous || !place.verification)) return
      const attempt: Attempt = {
        ...itemIdentity(e),
        origin: place.quick
          ? 'quick'
          : place.kind === 'review'
            ? 'review'
            : e.quick
              ? 'inline'
              : e.purpose === 'recap' || e.purpose === 'joint'
                ? 'recap'
                : 'practice',
        firstSubmission: !previous,
        retryOf: previous?.id,
        previousAssistance: !!previous || value.assisted,
        knowledge: e.knowledge,
        previewed: e.previewed || book.runs?.some((r) => r.exposedItems?.includes(e.id)),
        depth: e.depth,
        requiredOutcome: effectiveScope(course, e.objectiveId).required,
        details: e.details,
        scopeRevision: effectiveScope(course, e.objectiveId).revision,
        linkedObjectiveId: e.linkedObjectiveId,
        dueBefore: place.verification?.due,
        ...value,
        sessionId: place.id,
        exerciseId: e.id,
        objectiveId: e.objectiveId,
        day: localDay(),
        skill: e.skill,
        question:
          e.type === 'choice'
            ? choiceQuestion(e)
            : value.review?.lang === 'en' && 'questionEn' in e
              ? (e.questionEn ?? e.question)
              : e.question,
        feedback:
          e.type === 'choice' && e.followUps && value.response
            ? selectedText(e, value.response, 'why') + '\n' + value.feedback
            : value.feedback,
        refs: e.refs,
        variation:
          course.attempts.some((a) => a.objectiveId === e.objectiveId) &&
          !course.attempts.some((a) => a.exerciseId === e.id),
      }
      const change: Partial<Notebook> = { course: { ...course, attempts: [...course.attempts, attempt] } }
      if (current?.id === place.id) {
        const inputs = { ...current.inputs }
        delete inputs[e.id]
        change.place = {
          ...checkpointPlace(current, timer.read()),
          inputs,
          draft: current.plan
            ? visibleSteps(current.plan)[current.step]?.exerciseId === e.id
              ? undefined
              : current.draft
            : current.step === index
              ? undefined
              : current.draft,
        }
      }
      if (runs?.some((r) => r.id === place.id))
        change.runs = runs.map((r) => {
          if (r.id !== place.id) return r
          const unfinished = { ...r.unfinished }
          delete unfinished[e.id]
          return {
            ...r,
            unfinished: Object.keys(unfinished).length ? unfinished : undefined,
            missed: r.missed.filter((id) => id !== e.id),
          }
        })
      return change
    })
  }
  const card = (e: Exercise) => (
    <div key={e.id} className="stack">
      <ExerciseCard
        key={e.id}
        actions={actions}
        exercise={e}
        quickCheck={place.quick}
        book={book.id}
        signal={activity.signal}
        elapsed={timer.read}
        stepStarted={stepStarted}
        attempt={attemptFor(e.id)}
        online={actions.ai}
        consent={!!path.consent}
        lang={path.answerLang ?? (e.lang ? 'it' : path.lang)}
        setLang={(lang: Lang) => {
          setPath({ answerLang: lang })
          void request('path', { action: 'settings', book: book.id, answerLang: lang }).catch(() => {})
        }}
        input={
          step.kind === 'read'
            ? place.inputs?.[e.id]
            : { ...place.inputs?.[e.id], draft: place.draft ?? place.inputs?.[e.id]?.draft }
        }
        edit={(change) => {
          // A reading can have several independent checks. Keep the existing
          // top-level written draft for a single exercise or review step.
          const { draft = place.draft } = change
          const input = { ...place.inputs?.[e.id], ...change }
          patch({
            draft: step.kind === 'read' ? undefined : draft,
            inputs: { ...place.inputs, [e.id]: input },
          })
        }}
        consulted={
          !!place.consulted ||
          !!place.inputs?.[e.id]?.consulted ||
          previouslyHelped(book, today, e.id, place.verification?.day)
        }
        showTheory={(assisted) => setTheory({ exercise: e, assisted })}
        answered={(value) => record(e, value)}
      />
      {place.kind === 'review' && attemptFor(e.id) && (
        <div className="inset">
          <p>{meta?.reason}</p>
          {place.quick && (
            <QuickResult
              actions={actions}
              exercise={e}
              contents={raw}
              attempt={attemptFor(e.id)!}
              seconds={timer.read}
            />
          )}
        </div>
      )}
      <Specific
        actions={actions}
        exercise={e}
        contents={raw}
        skip={() => (step.kind === 'read' ? patch({ skipped: [...(place.skipped ?? []), e.id] }) : advance())}
      />
    </div>
  )
  const sources = (refs: Ref[]) => (
    <References
      actions={{
        ...actions,
        source: (ref) => {
          const ids =
            step.kind === 'exercise'
              ? [step.exercise.id]
              : step.kind === 'read'
                ? contents[step.part].exercises.filter((e) => e.quick).map((e) => e.id)
                : []
          const inputs = { ...place.inputs }
          for (const id of ids) if (!attemptFor(id)) inputs[id] = { ...inputs[id], consulted: true }
          patch({ inputs })
          actions.source(ref)
        },
      }}
      refs={refs}
    />
  )
  // The path then shows the paused lesson, with the button to resume it.
  function pause(exit = false) {
    patch({ paused: true, stepStarted, exitedAt: exit ? Date.now() : undefined })
    if (!resting) activity.abort()
  }
  function interrupt() {
    leaveLesson(actions, timer.read())
    activity.abort()
  }
  function moveTo(step: number, push = true) {
    const from = steps[index],
      to = steps[step]
    const inputs = { ...place.inputs }
    if (from?.kind === 'exercise' && (place.draft || place.consulted))
      inputs[from.exercise.id] = {
        ...inputs[from.exercise.id],
        draft: place.draft,
        consulted: place.consulted || inputs[from.exercise.id]?.consulted,
      }
    patch({
      step,
      // Revisit the same optional break without restarting its countdown. Ignore legacy scheduled breaks.
      breakAt: undefined,
      breakUntil:
        (place.breakAt === undefined ? place.breakUntil : undefined) ??
        (to?.kind === 'break' ? Date.now() + to.seconds * 1000 : undefined),
      exposedItems:
        from?.kind === 'exercise'
          ? [...new Set([...(place.exposedItems ?? []), from.exercise.id])]
          : place.exposedItems,
      inputs,
      stepStarted: timer.read(),
      draft: to?.kind === 'exercise' ? inputs[to.exercise.id]?.draft : undefined,
      inlineId: undefined,
      consulted: undefined,
    })
    if (push) navigation.visit(addresses[step])
  }
  function finish() {
    const seconds = timer.read()
    const title =
      (resting ? place.parts.slice(0, 1) : place.parts)
        .flatMap((id) => partOf(id)?.title ?? [])
        .join(' · ') || undefined
    update((latest) => finishPatch(latest, 'place', { id: place.id, title, day: today, seconds }))
    finished({ ...place, seconds })
  }
  function advance() {
    if (last) finish()
    else moveTo(index + 1)
  }

  const next = steps[index + 1]
  const part = step.kind === 'read' ? partOf(step.part) : undefined
  const objective =
    step.kind === 'exercise'
      ? book.course.objectives.find((o) => o.id === step.exercise.objectiveId)
      : undefined
  return (
    <div className={styles.player} lang="it">
      <div className="spread wrap">
        <button
          className="link"
          autoFocus={place.paused === false}
          onClick={() => {
            pause(true)
            actions.go('Today')
          }}
        >
          <ArrowLeft size={17} />
          Salva ed esci
        </button>
        <span className="row muted small" role="timer">
          <Clock3 size={16} />
          {clock(timer.seconds)} attivi
        </span>
      </div>
      <UndoScope actions={actions} contents={raw} />
      <div className="steps">
        {steps.map((s, i) => (
          <span key={i} className={i <= index ? 'on' : ''} data-read={s?.kind === 'read' || undefined} />
        ))}
      </div>
      <article className={'panel ' + styles.sheet} key={index}>
        {step.kind === 'read' ? (
          <>
            <div className="eyebrow">Lettura · circa {meta ? Math.round(meta.seconds / 60) : 15} min</div>
            <h1>{part?.title}</h1>
            <LessonView
              actions={actions}
              part={part}
              showExample={place.parts.length === 1}
              optionalBlocks={part ? optionalBlocks(book.course, part, contents[step.part]) : undefined}
              lesson={contents[step.part].lesson}
              id={'l-' + step.part}
              check={(slot) => {
                const exercise = contents[step.part].exercises.find((e) => e.id === slot.id)
                return (
                  exercise &&
                  !place.skipped?.includes(exercise.id) &&
                  (!place.plan || place.plan.some((s) => s.exerciseId === exercise.id)) && (
                    <div
                      onFocusCapture={() => {
                        if (place.inlineId !== exercise.id) patch({ inlineId: exercise.id })
                      }}
                      onBlurCapture={(ev) => {
                        if (!ev.currentTarget.contains(ev.relatedTarget)) patch({ inlineId: undefined })
                      }}
                    >
                      {card(exercise)}
                    </div>
                  )
                )
              }}
            />
            {sources(uniqueRefs(part?.objectives.flatMap((o) => o.refs) ?? []))}
          </>
        ) : step.kind === 'oral' ? (
          <div className="stack">
            <h2>Riepilogo orale facoltativo</h2>
            <p>Spiega a voce lo scopo di ogni concetto e fai un esempio. Non è prevista una valutazione.</p>
          </div>
        ) : step.kind === 'pending' ? (
          <div className="stack">
            <h2>Verifica in attesa</h2>
            <p>
              {book.course.objectives.find((o) => o.id === meta?.objectiveId)?.title} · Nessuna domanda
              compatibile con la profondità scelta.
            </p>
            {replacement.error && <p role="alert">{replacement.error}</p>}
            {actions.ai && path.consent && meta?.objectiveId ? (
              <button
                className="secondary"
                disabled={replacement.waiting || actions.saveStatus !== 'saved'}
                onClick={replacement.repair ?? (() => replacement.request(meta.objectiveId!))}
              >
                {replacement.waiting
                  ? 'In preparazione…'
                  : replacement.repair
                    ? 'Genera verifiche mancanti'
                    : 'Genera una sostituzione'}
              </button>
            ) : (
              <small>Puoi richiedere una sostituzione quando il corso è autorizzato e connesso.</small>
            )}
          </div>
        ) : (
          <>
            {meta?.phase === 'recap' && (
              <div className="eyebrow">
                {meta.reason} · {meta.seconds / 60} min
              </div>
            )}
            {objective && <p className="small">{objective.title}</p>}
            {card(step.exercise)}
            {sources(step.exercise.refs)}
          </>
        )}
        <hr />
        <div className="spread wrap">
          {index > 0 && steps[index - 1]?.kind !== 'break' ? (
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
                  ? next?.kind === 'read'
                    ? 'Leggi la parte successiva'
                    : 'Passa agli esercizi'
                  : 'Avanti'}
            <ArrowRight size={17} />
          </button>
        </div>
      </article>
      {theory && (
        <TheoryDialog close={() => setTheory(undefined)} assisted={theory.assisted}>
          {pathObjectives(path)
            .filter(
              ({ id }) => id === theory.exercise.objectiveId || id === theory.exercise.linkedObjectiveId,
            )
            .map(({ id, title, part, description }) => (
              <section className="stack" key={id}>
                <h3>{title}</h3>
                {contents[part.id] ? (
                  <LessonView
                    id={'theory-' + id}
                    actions={actions}
                    part={part}
                    lesson={contents[part.id].lesson}
                    optionalBlocks={optionalBlocks(book.course, part, contents[part.id])}
                    theoryFor={id}
                  />
                ) : (
                  <p>{description}</p>
                )}
              </section>
            ))}
        </TheoryDialog>
      )}
      <div className="row center">
        <button className="secondary" onClick={() => setConfirming(true)}>
          <X size={17} />
          {interruptLabel(place)}
        </button>
      </div>
      {confirming && (
        <ConfirmInterrupt
          place={place}
          close={() => setConfirming(false)}
          interrupt={interrupt}
          pause={() => pause()}
        />
      )}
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
  const missed =
    place.plan?.filter(
      (s) =>
        s.required &&
        (s.phase === 'pending' || (s.exerciseId && !finals.some((a) => a.exerciseId === s.exerciseId))),
    ).length ?? 0
  return (
    <section className="panel studyBox center stack" lang="it">
      <div className="largeIcon">{missed ? <Clock3 size={30} /> : <CheckCircle2 size={30} />}</div>
      <h1>
        {place.kind === 'review'
          ? missed
            ? 'Ripasso incompleto'
            : 'Ripasso completato'
          : missed
            ? 'Sessione conclusa'
            : 'Sessione completata'}
      </h1>
      {place.kind === 'review' ? (
        <p>
          {finals.length} risposte · {missed} saltate · {dueObjectives(book.course, today).length} argomenti
          ancora in scadenza
        </p>
      ) : (
        !!missed && <p>Da completare · {missed} attività</p>
      )}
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

function QuickResult({
  actions,
  exercise,
  attempt,
  contents,
  seconds,
}: {
  actions: Actions
  exercise: Exercise
  attempt: Attempt
  contents: Contents
  seconds: () => number
}) {
  const { today, book, update } = actions
  const objectiveId = exercise.objectiveId
  const status = statusFor(book.course, objectiveId, today)
  const passed = attempt.result === 'correct' && !attempt.assisted
  const due = status.due <= today
  const more = reviewPlace(book.course, contents, today, 5, { objectiveId })
  const open = () =>
    update((latest) => {
      if (!more || latest.place?.id !== attempt.sessionId) return
      const close = finishPatch(latest, 'place', { id: attempt.sessionId, day: today, seconds: seconds() })
      return close ? { ...close, place: { ...more, startedAt: Date.now() } } : undefined
    })
  return (
    <>
      <strong>
        {due
          ? passed
            ? 'Resta da verificare · ' + (status.nextSkill === 'apply' ? 'applicazione' : 'spiegazione')
            : 'La scadenza resta invariata.'
          : 'Prossimo ripasso ' + dayName(status.due, today)}
      </strong>
      {due && more && (
        <button className="secondary" disabled={actions.saveStatus !== 'saved'} onClick={open}>
          Ripassa questo punto
        </button>
      )}
    </>
  )
}
