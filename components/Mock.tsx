import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Clock3, FileText } from 'lucide-react'
import type { Notebook, Source } from '../lib/types'
import { clock } from '../lib/dates'
import { Modal } from './Common'
import styles from './Mock.module.css'

type Props = {
  book: Notebook
  update: (patch: Partial<Notebook>) => void
  close: () => void
}

type Prompt = { page: number; text: string; points?: number }

function promptsFor(source: Source): Prompt[] {
  return source.pages.flatMap((page) => {
    const questions = source.questions.filter((q) => q.page === page.number)
    if (questions.length) return questions
    // A scanned paper can still be taken using the original PDF.
    return [
      { page: page.number, text: page.text || 'Answer the questions on this page of the original PDF.' },
    ]
  })
}

export function MockExam({ book, update, close }: Props) {
  const mock = book.mock!
  const source = book.course.sources.find((s) => s.id === mock.sourceId)
  const prompts = useMemo(() => (source ? promptsFor(source) : []), [source])
  const [index, setIndex] = useState(() => {
    if (mock.finished) return 0
    const next = prompts.findIndex((_, i) => !mock.answers[i]?.trim())
    return next === -1 ? 0 : next
  })
  const [now, setNow] = useState(Date.now)
  const [confirm, setConfirm] = useState(false)
  const remaining = Math.max(0, Math.ceil((mock.end - now) / 1000))
  const finished = mock.finished ?? (remaining === 0 ? mock.end : undefined)

  useEffect(() => {
    if (finished) return
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [finished])

  useEffect(() => {
    if (finished && !mock.finished) update({ mock: { ...mock, finished } })
  }, [finished, mock, update])

  const prompt = prompts[index]
  if (!source || !prompt) {
    return (
      <section className="panel stack">
        <h2>This paper is unavailable</h2>
        <button
          className="secondary"
          onClick={() => {
            update({ mock: undefined })
            close()
          }}
        >
          Back to course
        </button>
      </section>
    )
  }

  const answered = prompts.filter((_, i) => mock.answers[i]?.trim()).length
  const pdf = '/api/file?id=' + encodeURIComponent(source.id) + '#page=' + prompt.page
  function save(value: string) {
    if (mock.finished || Date.now() >= mock.end) return
    const answers = prompts.map((_, i) => (i === index ? value : mock.answers[i] || ''))
    update({ mock: { ...mock, answers } })
  }

  return (
    <section className={styles.exam}>
      <div className="spread wrap">
        <div>
          <div className="eyebrow">{finished ? 'Review your answers' : 'Timed mock exam'}</div>
          <h1>{source.name}</h1>
        </div>
        <div className="row wrap">
          {finished ? (
            <>
              <span className="muted">{clock(Math.round((finished - mock.start) / 1000))} elapsed</span>
              <button className="primary" onClick={close}>
                Back to course
              </button>
            </>
          ) : (
            <>
              <strong role="timer" className={'row ' + styles.time + (remaining <= 60 ? ' dangerText' : '')}>
                <Clock3 size={18} />
                {clock(remaining)} left
              </strong>
              <button className="secondary" onClick={() => setConfirm(true)}>
                Finish exam
              </button>
            </>
          )}
        </div>
      </div>

      <div className={'panel stack ' + styles.content}>
        {finished && (
          <p role="status">
            {finished === mock.end ? 'Time’s up.' : 'Exam complete.'} Your answers are saved for manual
            review.
          </p>
        )}
        <div className="spread wrap">
          <label className="row">
            <select
              aria-label="Go to question"
              value={index}
              onChange={(event) => setIndex(Number(event.target.value))}
            >
              {prompts.map((_, i) => (
                <option key={i} value={i}>
                  Question {i + 1} of {prompts.length}
                  {mock.answers[i]?.trim() ? ' ✓' : ''}
                </option>
              ))}
            </select>
          </label>
          <span className="muted">
            {answered} of {prompts.length} answered
          </span>
        </div>
        <div className={source.pdf ? styles.split : ''}>
          {source.pdf && (
            <div className="stack">
              <iframe title={'Exam paper, page ' + prompt.page} key={pdf} src={pdf} />
              <a className="link" href={pdf} target="_blank" rel="noreferrer">
                <FileText size={16} />
                Open original PDF
                <ArrowUpRight size={15} />
              </a>
            </div>
          )}
          <div className="stack">
            <div className="eyebrow">
              {source.pdf ? 'Page ' : 'Paragraph '}
              {prompt.page}
              {prompt.points != null && ' · ' + prompt.points + (prompt.points === 1 ? ' point' : ' points')}
            </div>
            <p aria-live="polite" className={styles.prompt}>
              {prompt.text}
            </p>
            {finished ? (
              <div className="stack">
                <strong>Your answer</strong>
                <div className="inset prose">{mock.answers[index]?.trim() || 'No answer submitted'}</div>
              </div>
            ) : (
              <label>
                Your answer
                <textarea
                  rows={7}
                  value={mock.answers[index] || ''}
                  onChange={(event) => save(event.target.value)}
                />
              </label>
            )}
            <div className="spread wrap">
              <button className="secondary" disabled={!index} onClick={() => setIndex(index - 1)}>
                <ChevronLeft size={17} />
                Previous
              </button>
              {index + 1 < prompts.length ? (
                <button className="primary" onClick={() => setIndex(index + 1)}>
                  Next
                  <ChevronRight size={17} />
                </button>
              ) : finished ? (
                <button className="secondary" onClick={close}>
                  Done
                  <Check size={17} />
                </button>
              ) : (
                <button className="primary" onClick={() => setConfirm(true)}>
                  Finish exam
                  <Check size={17} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {confirm && !finished && (
        <Modal title="Finish this exam?" close={() => setConfirm(false)}>
          <p>
            You’ve answered {answered} of {prompts.length} questions. Finishing locks your answers for review.
          </p>
          <div className="spread wrap">
            <button className="secondary" onClick={() => setConfirm(false)}>
              Keep working
            </button>
            <button
              className="primary"
              onClick={() => {
                update({ mock: { ...mock, finished: Math.min(Date.now(), mock.end) } })
                setConfirm(false)
              }}
            >
              Submit answers
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
