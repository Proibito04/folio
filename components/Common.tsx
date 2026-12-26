import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, FileText, Pause, Play, X, Sparkles } from 'lucide-react'
import { lookup, message, request } from '../lib/client'
import type { Actions } from '../lib/client'
import { clock } from '../lib/dates'
import { closeRun } from '../lib/session'
import { useLessonClock } from './useLessonClock'
import type { Place, Ref } from '../lib/types'

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // Close while the dialog is still mounted so the browser restores focus to its opener.
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      className={wide ? 'wide' : ''}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogBody">
        <div className="spread">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function References({ actions, refs }: { actions: Actions; refs: Ref[] }) {
  return (
    <div className="row wrap">
      {refs.map((ref) => {
        const { source } = lookup(actions.book.course, ref)
        return (
          source && (
            <button
              className="sourceLink"
              onClick={() => actions.source(ref)}
              key={ref.sourceId + '-' + ref.page}
            >
              <FileText size={15} />
              {source.name} · {source.pdf || source.sample ? 'p.' : '¶'} {ref.page}
              <ArrowUpRight size={14} />
            </button>
          )
        )
      })}
    </div>
  )
}

/** Drop the open lesson and go back to the path. Corrected answers and studied time stay. */
export function leaveLesson({ book, update, go, today }: Actions, seconds: number) {
  const { id } = book.place!
  update(({ place, studied = 0, course, runs = [] }) =>
    place?.id === id
      ? {
          place: undefined,
          studied: studied + seconds,
          runs: [...runs, closeRun(place, course.attempts, today, seconds, 'interrupted')],
        }
      : undefined,
  )
  go('Percorso')
}

export const interruptLabel = (place: Place) =>
  place.kind === 'review' ? 'Interrompi il ripasso' : 'Interrompi la lezione'

export function ConfirmInterrupt({
  place,
  close,
  interrupt,
  pause,
}: {
  place: Place
  close: () => void
  interrupt: () => void
  /** Missing when the lesson is already paused. */
  pause?: () => void
}) {
  const drafts = [place.draft, ...Object.values(place.inputs ?? {}).map((i) => i.draft)]
  return (
    <Modal
      title={'Vuoi davvero interrompere ' + (place.kind === 'review' ? 'il ripasso?' : 'la lezione?')}
      close={close}
    >
      <p lang="it">
        Le risposte già corrette restano salvate, ma la prossima volta ricomincerai dall’inizio.
        {drafts.some((text) => text?.trim()) && ' La risposta che stai scrivendo andrà persa.'}
      </p>
      <div className="row end wrap" lang="it">
        <button className="secondary" onClick={interrupt}>
          Sì
        </button>
        <button className={pause ? 'secondary' : 'primary'} onClick={close}>
          No
        </button>
        {pause && (
          <button className="primary" onClick={pause}>
            <Pause size={17} />
            Metti in pausa
          </button>
        )}
      </div>
    </Modal>
  )
}

export function Paused({ actions }: { actions: Actions }) {
  const { book, saveStatus, resume, go } = actions
  const { place, session } = book
  const review = place?.kind === 'review'
  // The saved time replaces this tab's snapshot, which can be ahead if another device interrupted.
  const { seconds } = useLessonClock(actions, place ? 'place' : 'session', false)
  const [confirming, setConfirming] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <>
      <section className="panel studyBox center stack" lang={place ? 'it' : 'en'}>
        <h2 ref={heading} tabIndex={-1}>
          {place ? (review ? 'Ripasso in pausa' : 'Lezione in pausa') : 'Session paused'}
        </h2>
        <p>
          {place
            ? 'Passaggio ' + (place.step + 1) + ' · ' + clock(seconds) + ' di studio'
            : 'Activity ' + (session!.index + 1) + ' · ' + clock(seconds) + ' studied'}
        </p>
        <p role="status">
          {place
            ? {
                saving: 'Salvataggio in corso…',
                saved: 'Progressi salvati.',
                error: 'Salvataggio non riuscito. Riprova prima di chiudere.',
              }[saveStatus]
            : {
                saving: 'Saving progress…',
                saved: 'Progress saved.',
                error: 'Could not save. Retry before closing.',
              }[saveStatus]}
        </p>
        <button className="primary" disabled={saveStatus !== 'saved'} onClick={resume}>
          <Play size={18} />
          {place ? (review ? 'Riprendi ripasso' : 'Riprendi lezione') : 'Resume'}
        </button>
        {place && (
          <>
            <button className="secondary" onClick={() => setConfirming(true)}>
              <X size={17} />
              {interruptLabel(place)}
            </button>
            <button className="link" onClick={() => go('Today')}>
              <ArrowLeft size={17} />
              Torna a Oggi
            </button>
          </>
        )}
      </section>
      {place && confirming && (
        <ConfirmInterrupt
          place={place}
          close={() => setConfirming(false)}
          interrupt={() => leaveLesson(actions, seconds)}
        />
      )}
    </>
  )
}

export function Send<T>({
  title,
  task,
  data,
  close,
  apply,
  pause,
}: {
  title: string
  task: 'objectives' | 'lesson' | 'feedback' | 'clarify'
  data: unknown
  close: () => void
  apply: (value: T) => void
  pause?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [controller] = useState(() => new AbortController())
  const [error, setError] = useState('')
  const input = JSON.stringify(data, null, 2)
  async function send() {
    try {
      setBusy(true)
      const result = await request('ai', { task, input, consent: true }, controller.signal)
      if (controller.signal.aborted) return
      apply(result)
      close()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close()
      }}
    >
      <p>
        These are the excerpts and study details Folio will send to OpenAI using your connected ChatGPT plan.
      </p>
      <pre className="preview">{input}</pre>
      {error && <p role="alert">{error}</p>}
      <div className="row end">
        {busy && pause ? (
          <button
            className="secondary"
            onClick={() => {
              controller.abort()
              close()
              pause()
            }}
          >
            <Pause size={16} />
            Pause session
          </button>
        ) : (
          <button className="secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
        )}
        <button className="primary" disabled={busy} onClick={send}>
          <Sparkles size={16} />
          {busy ? 'Working…' : 'Send to ChatGPT'}
        </button>
      </div>
    </Modal>
  )
}
