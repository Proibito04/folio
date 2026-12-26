import { useState } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock3,
  Lightbulb,
  Pause,
  RotateCcw,
  Sparkles,
  Timer,
} from 'lucide-react'
import { clock, formatDate } from '../lib/dates'
import { excerpt, type Actions } from '../lib/client'
import { finishPatch } from '../lib/lesson-clock'
import { lessonFor, gradeAnswer } from '../lib/tutor'
import { planSession, statusFor } from '../lib/planner'
import type { Session, Lesson, Feedback, Attempt } from '../lib/types'
import { Paused, References, Send } from './Common'
import { Clarify } from './Clarify'
import { TheoryButton, TheoryDialog } from './Theory'
import { useLessonClock } from './useLessonClock'

export function Study(actions: Actions) {
  const { book, today, update, go } = actions
  const { course, session: s } = book
  const [summary, setSummary] = useState<{ id: string; seconds: number }>()
  const [send, setSend] = useState<'lesson' | 'feedback'>()
  const [theory, setTheory] = useState(false)
  const timer = useLessonClock(actions, 'session', !!s && !s.paused)
  if (!s) {
    const plan = planSession(course, today, book.time?.day === today ? book.time.minutes : course.minutes)
    const done = course.attempts.filter((a) => a.sessionId === summary?.id)
    const duration = plan.activities.reduce((sum, a) => sum + a.minutes, 0)
    return (
      <section className="panel studyBox center stack">
        <div className="largeIcon">{summary ? <CheckCircle2 size={30} /> : <BookOpen size={30} />}</div>
        <h1>{summary ? 'Session complete' : course.name}</h1>
        {summary && (
          <p>
            {clock(summary.seconds)} studied · {done.length} {done.length === 1 ? 'attempt' : 'attempts'}{' '}
            saved
          </p>
        )}
        {summary ? (
          <div className="stack">
            {[...new Set(done.map((a) => a.objectiveId))].map((id) => {
              const state = statusFor(course, id, today)
              return (
                <div key={id} className="spread inset">
                  <strong>{course.objectives.find((o) => o.id === id)?.title}</strong>
                  <span>
                    {state.mistake || state.assisted
                      ? 'Retry next session'
                      : 'Review ' + formatDate(state.due)}
                  </span>
                </div>
              )
            })}
          </div>
        ) : (
          <p>
            {duration
              ? duration +
                ' min · ' +
                plan.activities
                  .map((a) => course.objectives.find((o) => o.id === a.objectiveId)?.title)
                  .join(' → ')
              : 'No activities are due right now.'}
          </p>
        )}
        <div className="row center wrap">
          {summary ? (
            <button className="secondary" onClick={actions.history}>
              Study history
            </button>
          ) : (
            duration > 0 && (
              <button className="primary" onClick={() => actions.start(plan.activities, duration)}>
                Start session <ArrowRight size={17} />
              </button>
            )
          )}
          <button className={summary ? 'primary' : 'secondary'} onClick={() => go('Today')}>
            {summary ? 'Back to Today' : 'View today’s plan'}
          </button>
        </div>
      </section>
    )
  }
  const session = s
  const activity = s.activities[s.index]
  const obj = course.objectives.find((o) => o.id === activity.objectiveId)!
  const lesson = s.lesson?.keyPoints.length ? s.lesson : lessonFor(course, activity, s.variant)
  const attempt = course.attempts.find((a) => a.id === s.attemptId)
  const showExplanation =
    lesson.keyPoints.length > 0 && (attempt?.result === 'incorrect' || attempt?.result === 'partial')
  const status = statusFor(course, obj.id, today)
  const studyRefs = obj.refs.flatMap((r) => excerpt(course, r)).slice(0, 5)
  const patterns = course.sources
    .filter((src) => !src.heldOut)
    .flatMap((src) =>
      src.questions
        .filter(
          (q) =>
            q.objectiveIds.includes(obj.id) &&
            src.pages.some((p) => p.number === q.page && (!p.needsAttention || p.details)),
        )
        .map((q) => ({ task: q.task, text: q.text.slice(0, 1500), points: q.points })),
    )
    .slice(0, 2)
  const evidence =
    studyRefs.length > 0 &&
    !!lesson.keyPoints.length &&
    (!lesson.ai ||
      lesson.refs.every((ref) => studyRefs.some((p) => p.page === ref.page && p.sourceId === ref.sourceId)))
  const last = s.index === s.activities.length - 1
  function patch(changes: Partial<Session>) {
    update({ session: { ...session, lesson, elapsed: timer.read(), ...changes } })
  }
  function pause() {
    if (!session.paused) patch({ paused: true })
  }
  function grade(value: Feedback, ai = false) {
    const seconds = timer.read()
    const result: Attempt = {
      ...value,
      ai,
      id: crypto.randomUUID(),
      sessionId: session.id,
      origin: activity.kind === 'review' ? 'review' : 'practice',
      firstSubmission: !session.retry,
      previousAssistance: session.assisted,
      day: today,
      objectiveId: obj.id,
      skill: activity.skill,
      question: lesson.question,
      refs: lesson.refs,
      answer: session.answer.trim(),
      assisted: session.assisted,
      seconds: seconds - session.stepStarted,
      variation:
        course.attempts.some((a) => a.objectiveId === obj.id) &&
        !course.attempts.some((a) => a.objectiveId === obj.id && a.question === lesson.question),
    }
    update({
      course: { ...course, attempts: [...course.attempts, result] },
      session: { ...session, lesson, attemptId: result.id, stage: 'feedback', elapsed: seconds },
    })
  }
  function repeat(scratch = false) {
    patch({
      variant: session.variant + 1,
      lesson: undefined,
      attemptId: undefined,
      answer: '',
      assisted: scratch,
      hint: false,
      retry: true,
      stage: scratch ? 'learn' : 'question',
      stepStarted: timer.read(),
    })
  }
  function finish() {
    const seconds = timer.read()
    update((latest) => finishPatch(latest, 'session', { id: session.id, day: today, seconds }))
    setSummary({ id: session.id, seconds })
  }
  function advance() {
    if (last) {
      finish()
      return
    }
    const next = session.activities[session.index + 1]
    const state = statusFor(course, next.objectiveId, today)
    patch({
      index: session.index + 1,
      stage: state.attempted ? 'question' : 'learn',
      stepStarted: timer.read(),
      lesson: undefined,
      attemptId: undefined,
      assisted: false,
      hint: false,
      answer: '',
      variant: course.attempts.filter((a) => a.objectiveId === next.objectiveId && a.skill === next.skill)
        .length,
      retry: false,
    })
  }
  const explanation = (
    <>
      <p className="prose">{lesson.explanation}</p>
      <div className="inset stack">
        <strong className="row">
          <Lightbulb size={18} />
          Worked example
        </strong>
        <p className="prose">{lesson.example}</p>
      </div>
    </>
  )
  return (
    <div className="studyWrap stack">
      <div className="spread wrap">
        <button
          className="link"
          onClick={() => {
            pause()
            go('Today')
          }}
        >
          <ArrowLeft size={17} />
          Save and exit
        </button>
        {!s.paused && (
          <div className="row">
            {!last && (
              <button
                className="link"
                onClick={() => {
                  const activities = session.activities.slice(0, s.index + 1)
                  patch({ activities, minutes: activities.reduce((sum, a) => sum + a.minutes, 0) })
                }}
              >
                <Timer size={16} />
                Shorten session
              </button>
            )}
            <span className="row" role="timer" aria-label="Active study time">
              <Clock3 size={17} />
              {clock(timer.seconds)}
            </span>
            <button className="link" onClick={pause}>
              <Pause size={18} />
              Pause
            </button>
          </div>
        )}
      </div>
      <div className="steps">
        {s.activities.map((_, i) => (
          <span className={i <= s.index ? 'on' : ''} key={i} />
        ))}
      </div>
      {s.paused ? (
        <Paused actions={actions} />
      ) : (
        <section className="panel stack studyPanel">
          <div className="spread wrap">
            <div className="eyebrow">
              Activity {s.index + 1} of {s.activities.length} ·{' '}
              {s.retry ? 'Variation' : activity.kind === 'new' ? 'New topic' : activity.kind} ·{' '}
              {activity.skill}
            </div>
            {s.stage === 'question' && lesson.keyPoints.length > 0 && (
              <TheoryButton
                english
                open={() => {
                  if (!s.assisted) patch({ assisted: true })
                  setTheory(true)
                }}
              />
            )}
          </div>
          <h1>{obj.title}</h1>
          {!lesson.keyPoints.length && s.stage !== 'feedback' && (
            <div className="warning stack">
              <strong>Source details needed</strong>
              <p>Check the page below and add the missing details before grading.</p>
              <References actions={actions} refs={lesson.refs} />
            </div>
          )}
          {s.stage === 'learn' && (
            <>
              {explanation}
              <div className="spread wrap">
                <button className="link" onClick={() => patch({ stage: 'question' })}>
                  I already know this
                </button>
                <button className="primary" onClick={() => patch({ stage: 'question' })}>
                  Try a question <ArrowRight size={17} />
                </button>
              </div>
            </>
          )}
          {s.stage === 'question' && (
            <>
              {theory && (
                <TheoryDialog english assisted close={() => setTheory(false)}>
                  <h3>{obj.title}</h3>
                  {explanation}
                </TheoryDialog>
              )}
              <h3 className="question prose">{lesson.question}</h3>
              <textarea
                autoFocus
                aria-label="Your answer"
                placeholder="Write your answer here…"
                rows={5}
                value={s.answer}
                onChange={(e) => patch({ answer: e.target.value })}
              />
              {s.hint && (
                <div className="inset prose">
                  <strong>Hint · </strong>
                  {lesson.hint}
                </div>
              )}
              <div className="spread wrap">
                <button
                  className="link"
                  disabled={s.hint}
                  onClick={() => patch({ hint: true, assisted: true })}
                >
                  <Lightbulb size={17} />
                  Show hint
                </button>
                <button
                  className="primary"
                  disabled={!s.answer.trim()}
                  onClick={() =>
                    lesson.ai && actions.ai && evidence
                      ? setSend('feedback')
                      : grade(gradeAnswer(course, activity, lesson, s.answer))
                  }
                >
                  {lesson.ai && actions.ai ? 'Preview grading request' : 'Check answer'}
                  <ArrowRight size={17} />
                </button>
              </div>
            </>
          )}
          {s.stage === 'feedback' && attempt && (
            <>
              <h3 className="question prose">{attempt.question}</h3>
              {showExplanation && <p className="inset prose">{lesson.explanation}</p>}
              <p className="prose">Your answer · {attempt.answer}</p>
              <div className={'inset stack ' + attempt.result}>
                <strong>
                  {attempt.result === 'correct'
                    ? 'Correct'
                    : attempt.result === 'partial'
                      ? 'Partially correct'
                      : attempt.result === 'incorrect'
                        ? 'Not quite'
                        : 'Ungraded'}
                  {attempt.ai ? ' · AI-generated feedback' : ''}
                </strong>
                <p>{attempt.feedback}</p>
                <small>
                  {attempt.result === 'ungraded'
                    ? 'This answer won’t count against you.'
                    : attempt.assisted
                      ? 'Try again without help next session.'
                      : attempt.result === 'incorrect'
                        ? 'Scheduled again for your next session.'
                        : (status.confirmed ? 'Confirmed on review · ' : '') +
                          'Next review on ' +
                          formatDate(status.due)}
                </small>
              </div>
              {lesson.keyPoints.length > 0 && (
                <details>
                  <summary>
                    {showExplanation ? 'Review the example' : 'Review the explanation and example'}
                  </summary>
                  <div className="stack">
                    {!showExplanation && <p className="prose">{lesson.explanation}</p>}
                    <p className="inset prose">{lesson.example}</p>
                  </div>
                </details>
              )}
              {actions.ai && evidence && (
                <Clarify key={attempt.id} attempt={attempt} lesson={lesson} pause={pause} />
              )}
              <div className="spread wrap">
                <button className="link" onClick={() => repeat()}>
                  <RotateCcw size={16} />
                  Try a variation
                </button>
                <button className="primary" onClick={advance}>
                  {last ? 'Finish session' : 'Next activity'}
                  <ArrowRight size={17} />
                </button>
              </div>
            </>
          )}
          <hr />
          <div className="spread wrap">
            <button
              className="link"
              onClick={() =>
                s.stage === 'feedback'
                  ? repeat(true)
                  : patch({
                      stage: 'learn',
                      answer: '',
                      hint: false,
                      assisted: s.assisted || status.attempted || session.stage === 'question',
                    })
              }
            >
              <RotateCcw size={16} />
              Start from scratch
            </button>
            {s.stage !== 'feedback' && evidence && (
              <button className="link" onClick={() => (actions.ai ? setSend('lesson') : actions.settings())}>
                <Sparkles size={16} />
                {actions.ai ? 'Generate with ChatGPT' : 'Connect ChatGPT'}
              </button>
            )}
            {s.stage === 'question' && !lesson.ai && actions.ai && evidence && (
              <button className="link" disabled={!s.answer.trim()} onClick={() => setSend('feedback')}>
                Check with ChatGPT
              </button>
            )}
          </div>
          {lesson.ai && <small>AI-generated lesson</small>}
          <References
            actions={{
              ...actions,
              source: (ref) => {
                if (s.stage === 'question') patch({ assisted: true })
                actions.source(ref)
              },
            }}
            refs={lesson.refs}
          />
        </section>
      )}
      {send === 'lesson' && (
        <Send<Lesson>
          title="Generate a lesson"
          task="lesson"
          pause={pause}
          data={{
            objective: obj.title,
            skill: activity.skill,
            format: course.format,
            minutes: activity.minutes,
            brief: activity.shorter,
            variant: s.variant,
            previous: course.attempts
              .filter((a) => a.objectiveId === obj.id)
              .slice(-3)
              .map((a) => a.question),
            sources: studyRefs,
            patterns,
          }}
          close={() => setSend(undefined)}
          apply={(v) => {
            if (
              v.refs.some((ref) => !studyRefs.some((r) => r.page === ref.page && r.sourceId === ref.sourceId))
            )
              throw Error('Lesson contained an unsupported reference. Please retry.')
            patch({ lesson: { ...v, ai: true }, answer: '', hint: false })
          }}
        />
      )}
      {send === 'feedback' && (
        <Send<Feedback>
          title="Check with ChatGPT"
          task="feedback"
          pause={pause}
          data={{
            question: lesson.question,
            keyPoints: lesson.keyPoints,
            answer: s.answer,
            sources: studyRefs,
          }}
          close={() => setSend(undefined)}
          apply={(v) => grade(v, true)}
        />
      )}
    </div>
  )
}
