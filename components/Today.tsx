import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  FilePlus2,
  History as HistoryIcon,
  ListChecks,
  PencilLine,
  RefreshCw,
  SlidersHorizontal,
  Sprout,
  Timer,
} from 'lucide-react'
import type { Actions } from '../lib/client'
import { formatDate } from '../lib/dates'
import { planSession, statusFor, examStats, inScope } from '../lib/planner'
import { References, Modal } from './Common'
import { TimeOfDayPhoto } from './TimeOfDayPhoto'
const kinds = {
  review: { title: 'Review', Icon: RefreshCw },
  new: { title: 'New topic', Icon: BookOpen },
  practice: { title: 'Practice', Icon: PencilLine },
}
export function Today(actions: Actions) {
  const { book, today, update, go, start, edit, add, history } = actions
  const { course, session } = book
  const [custom, setCustom] = useState(false)
  const [why, setWhy] = useState(false)
  const [short, setShort] = useState(false)
  const [expanded, setExpanded] = useState(-1)
  const [reset, setReset] = useState(false)
  const minutes = session?.minutes ?? (book.time?.day === today ? book.time.minutes : course.minutes)
  const plan = planSession(course, today, minutes, short)
  const activities = session?.activities || plan.activities
  const total = activities.reduce((sum, a) => sum + a.minutes, 0)
  const scope = course.objectives.filter(inScope)
  const stats = scope.map((o) => statusFor(course, o.id, today))
  const attempted = stats.filter((s) => s.attempted).length
  const revisited = stats.filter((s) => s.revisited).length
  const confirmed = stats.filter((s) => s.confirmed).length
  const hasScope = course.sources.some((s) => s.kind === 'syllabus')
  const noPlan = !activities.length
  // Materials without topics, as after starting a course over.
  const unplanned = !course.objectives.length && course.sources.length > 0
  const atRisk = course.objectives.filter((o) => plan.atRisk.includes(o.id))
  // One topic per slide is a rough list. Modules are a better way to save time.
  const draft = !book.sample && course.sources.some((s) => s.pdf)
  const nextReview = stats
    .map((s) => s.due)
    .filter((d) => d > today)
    .sort()[0]
  const caughtUp = noPlan && !!nextReview && !plan.atRisk.length
  const firstTime = activities
    .filter((a) => !statusFor(course, a.objectiveId, today).attempted)
    .reduce((sum, a) => sum + a.minutes, 0)
  const choose = (minutes: number) => {
    update({ time: { day: today, minutes } })
    setExpanded(-1)
    setCustom(false)
  }
  return (
    <>
      <section className="hero">
        <TimeOfDayPhoto className="heroArt" />
        <div className="heroContent">
          <div className="date">
            <CalendarDays size={18} />
            {formatDate(today, true)}
          </div>
          <h1>{session ? 'Continue studying' : caughtUp ? 'You’re caught up' : 'Today’s session'}</h1>
          {session ? (
            <p>
              Activity {session.index + 1} of {activities.length} · {minutes} min session
            </p>
          ) : caughtUp ? (
            <p>Next review on {formatDate(nextReview)}</p>
          ) : (
            <p>How much time do you have?</p>
          )}
          <div className="heroControls">
            {caughtUp ? (
              <button className="secondary" onClick={add}>
                Add material
              </button>
            ) : session ? (
              <button className="secondary" onClick={() => setReset(true)}>
                Replan
              </button>
            ) : (
              <div className="duration" role="group" aria-label="Available study time">
                {[5, 15, 30].map((m) => (
                  <button key={m} aria-pressed={minutes === m} onClick={() => choose(m)}>
                    {m} min
                  </button>
                ))}
                <button
                  title="Custom duration"
                  aria-label="Custom duration"
                  aria-pressed={![5, 15, 30].includes(minutes)}
                  onClick={() => setCustom(true)}
                >
                  {![5, 15, 30].includes(minutes) ? minutes + ' min' : <SlidersHorizontal size={17} />}
                </button>
              </div>
            )}
            <button
              className="primary start"
              disabled={session?.paused && actions.saveStatus !== 'saved'}
              onClick={() =>
                session
                  ? actions.resume()
                  : caughtUp
                    ? go('Course')
                    : unplanned
                      ? go('Percorso')
                      : noPlan
                        ? add()
                        : start(activities, minutes)
              }
            >
              {session
                ? 'Resume session'
                : caughtUp
                  ? 'Choose a topic'
                  : unplanned
                    ? 'Open Percorso'
                    : noPlan
                      ? 'Add material'
                      : 'Start session'}
              <ArrowRight size={19} />
            </button>
          </div>
        </div>
      </section>
      {plan.atRisk.length > 0 && !session && (
        <div className="warning">
          <strong>
            {plan.shortage
              ? plan.shortage + ' more minutes needed before the exam'
              : atRisk.length + (atRisk.length === 1 ? ' topic is' : ' topics are') + ' not in your plan yet'}
          </strong>
          <p>
            {plan.shortage
              ? 'At risk · '
              : 'Folio found no readable text to teach or check them, or they depend on one it can’t teach · '}
            {atRisk
              .slice(0, 3)
              .map((o) => o.title)
              .join(', ')}
            {atRisk.length > 3 && ' and ' + (atRisk.length - 3) + ' more'}
          </p>
          <div className="row wrap">
            {!!plan.shortage && (
              <>
                <button className="link" onClick={() => setShort(!short)}>
                  {short ? 'Use full activities' : 'Try shorter activities'}
                </button>
                <button className="link" onClick={edit}>
                  Change daily time
                </button>
              </>
            )}
            <button className="link" onClick={() => go('Course')}>
              Review topics <ArrowRight size={15} />
            </button>
            {!!plan.shortage && draft && (
              <button className="link" onClick={() => go('Percorso')}>
                Group topics into modules <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
      )}
      {short && !plan.atRisk.length && (
        <div className="inset spread">
          Using shorter activities{' '}
          <button className="link" onClick={() => setShort(false)}>
            Use full activities
          </button>
        </div>
      )}
      <div className={'dashboard ' + (activities.length === 3 && expanded === -1 ? 'three' : '')}>
        <section className="panel plan">
          <div className="spread sectionTop">
            <h2>Session plan</h2>
            <div className="row muted small">
              <Clock3 size={16} /> {total} min <span className="dot" /> {activities.length}{' '}
              {activities.length === 1 ? 'activity' : 'activities'}
            </div>
          </div>
          {caughtUp && (
            <div className="empty">
              <Check size={28} />
              <h3>No more reviews due today</h3>
              <p>
                Choose a topic from your course for extra practice, or return on {formatDate(nextReview)}.
              </p>
            </div>
          )}
          {noPlan && !caughtUp && (
            <div className="empty">
              <FilePlus2 size={29} />
              <h3>{unplanned ? 'Build your study path' : 'Add material to build your plan'}</h3>
              <p>
                {unplanned
                  ? 'Your materials are ready. Open Percorso to turn them into modules.'
                  : 'Paste a paragraph or upload your slides to get started.'}
              </p>
              <button className="secondary" onClick={() => go('Course')}>
                Review course
              </button>
            </div>
          )}
          {activities.map((a, i) => {
            const obj = course.objectives.find((o) => o.id === a.objectiveId)!
            const exam = examStats(course, obj.id)
            const { title, Icon } = kinds[a.kind]
            const done = session && session.index > i
            return (
              <div key={i} className={'activity ' + a.kind}>
                <button
                  className="activityBtn"
                  aria-expanded={expanded === i}
                  onClick={() => setExpanded(expanded === i ? -1 : i)}
                >
                  <span className="activityIcon">{done ? <Check size={23} /> : <Icon size={22} />}</span>
                  <span className="activityBody">
                    <span className="row wrap">
                      <strong>{obj.title}</strong>
                      <span className="tag">{done ? 'Done' : title}</span>
                    </span>
                    <span className="reason">{a.reason}</span>
                  </span>
                  <span className="activityTime">{a.minutes} min</span>
                  <ChevronDown size={17} className="chevron" />
                </button>
                {expanded === i && (
                  <div className="activityOpen stack">
                    <p>
                      {obj.description || obj.chapter} · {a.skill === 'apply' ? 'Apply' : 'Explain'}
                    </p>
                    {exam.count > 0 && <span className="small">{exam.label}</span>}
                    <References actions={actions} refs={obj.refs} />
                  </div>
                )}
              </div>
            )
          })}
          {!noPlan && (
            <div className="planEnd">
              <button className="link" onClick={() => setWhy(true)}>
                <CircleHelp size={17} />
                Why this plan?
              </button>
            </div>
          )}
        </section>
        <section className="panel progress">
          <div className="spread sectionTop">
            <h2>Course progress</h2>
            <button className="icon" aria-label="View course" onClick={() => go('Course')}>
              <ArrowUpRight size={21} />
            </button>
          </div>
          {(
            [
              ['Topics attempted', attempted],
              ['Revisited on a later day', revisited],
            ] as const
          ).map(([label, count], index) => (
            <div key={label} className="metric">
              <div className="spread">
                <span>{label}</span>
                <span className="counts">
                  <strong>{count}</strong> / {scope.length}
                </span>
              </div>
              <div className={'meter ' + (index ? 'gold' : '')}>
                <div style={{ width: (scope.length ? (count / scope.length) * 100 : 0) + '%' }} />
              </div>
            </div>
          ))}
          <div className="reviewed">
            <Sprout size={18} />
            {confirmed} confirmed on review
          </div>
          <button className="exam" onClick={edit}>
            <div className="calendar">
              <CalendarDays size={24} />
            </div>
            <span>
              <strong>
                {course.examDate
                  ? plan.days
                    ? plan.days + ' ' + (plan.days === 1 ? 'day' : 'days') + ' until exam'
                    : course.examDate === today
                      ? 'Exam today'
                      : 'Exam date passed'
                  : 'Set an exam date'}
              </strong>
              <small>
                {course.examDate ? formatDate(course.examDate) + ' · ' : ''}
                {course.format}
              </small>
            </span>
          </button>
        </section>
      </div>
      <div className="spread dashFooter">
        <div className="row muted">
          {book.sample ? (
            <>
              <span>Sample course</span>
              <span className="dot" />
              <button className="link" onClick={actions.create}>
                Create your own
              </button>
            </>
          ) : (
            <>
              <ListChecks size={17} />
              {hasScope ? 'Syllabus' : 'Material'} coverage · {scope.length - attempted} unattempted
            </>
          )}
        </div>
        <button className="link" onClick={history}>
          <HistoryIcon size={16} />
          Study history
        </button>
      </div>
      {custom && (
        <Modal title="Set study time" close={() => setCustom(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              choose(Number(new FormData(e.currentTarget).get('duration')))
            }}
          >
            <label>
              Minutes available today
              <input
                type="number"
                autoFocus
                required
                name="duration"
                min={1}
                max={240}
                defaultValue={minutes}
              />
            </label>
            <button className="primary">Update plan</button>
          </form>
        </Modal>
      )}
      {why && (
        <Modal title="Why this plan?" close={() => setWhy(false)}>
          <div className="stack">
            <p>
              Folio uses {hasScope ? 'the official syllabus' : 'your course material'} to track coverage. You
              have {scope.length - attempted} topics left to try, estimated at {plan.remainingMinutes}{' '}
              minutes.
            </p>
            <div className="inset stack">
              <strong className="row">
                <Timer size={19} />
                {minutes} minutes today
              </strong>
              <p>
                The plan reserves {firstTime} minutes for first attempts today.{' '}
                {plan.days ? 'You have ' + plan.days + ' study days left. ' : ''}Extra time goes to overdue
                reviews, mistakes and more practice.
              </p>
            </div>
            <p>
              Prerequisites come first. Past exams can break a tie between topics. Their frequency doesn’t
              predict future exam questions.
            </p>
            <p>A second correct answer without help on a different day confirms your progress on review.</p>
            <button
              className="secondary"
              onClick={() => {
                setWhy(false)
                go('Course')
              }}
            >
              View all topics <ArrowRight size={16} />
            </button>
          </div>
        </Modal>
      )}
      {reset && (
        <Modal title="Replan this session?" close={() => setReset(false)}>
          <p>
            Your submitted attempts will stay in study history. This ends your current session and discards
            any unsubmitted answer.
          </p>
          <div className="row end">
            <button className="secondary" onClick={() => setReset(false)}>
              Cancel
            </button>
            <button
              className="primary"
              onClick={() => {
                update({ session: undefined, studied: (book.studied || 0) + (session?.elapsed || 0) })
                setReset(false)
              }}
            >
              Replan
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
