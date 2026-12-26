import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, SendHorizontal } from 'lucide-react'
import type { Anchor, Passage } from '../lib/annotations'
import { message, request, type Actions } from '../lib/client'
import { pageChoices, recordHelp, selectionPage, type Help } from '../lib/selection'
import type { Ref } from '../lib/types'
import { Modal } from './Common'
import { ProposeQuestion } from './ProposeQuestion'
import styles from './Annotations.module.css'
import pathStyles from './Path.module.css'

export function SelectionChat({
  actions,
  selection: { anchor, passage },
  close,
}: {
  actions: Actions
  selection: { anchor: Anchor; passage: Passage }
  close: () => void
}) {
  const { book, ai } = actions
  const { course } = book
  const lesson = anchor.location.surface === 'lesson'
  const choices = pageChoices(course, passage)
  const verified = !!passage.refs?.length
  const [index, setIndex] = useState(verified ? 0 : -1)
  const [turns, setTurns] = useState<{ question: string; reply: string }[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [source, setSource] = useState<Ref>()
  const [hint, setHint] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, pending])
  const requestInFlight = useRef<AbortController | null>(null)
  useEffect(() => () => requestInFlight.current?.abort(), [])
  const label = (ref: Ref) => {
    const source = selectionPage(course, ref)?.source
    return source && source.name + ' · ' + (source.pdf || source.sample ? 'p. ' : '¶ ') + ref.page
  }
  async function send(question: string) {
    if (!question || requestInFlight.current || !ai) return
    const controller = new AbortController()
    requestInFlight.current = controller
    setPending(true)
    setError('')
    try {
      const result: { reply: string; ref?: Ref; help?: Help } = await request(
        'selection',
        {
          book: book.id,
          anchor,
          ref: choices[index],
          question,
          history: turns.slice(-4),
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      const { help } = result
      if (help) actions.update((book) => recordHelp(book, help))
      setHint(!!help)
      setSource(result.ref)
      setTurns((prev) => [...prev, { question, reply: result.reply }])
      if (draft.trim() === question) setDraft('')
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e))
    } finally {
      requestInFlight.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <Modal title="Chiedi sul passaggio" close={close}>
      <div className="stack" lang="it">
        <small>{passage.label}</small>
        <blockquote className={styles.quote} data-colour="mint">
          {anchor.quote}
        </blockquote>
        {lesson && (
          <>
            {!verified && (
              <p className="small">
                Il blocco non cita una pagina precisa. Puoi aggiungere una fonte della parte.
              </p>
            )}
            {choices.length > 0 && (
              <label>
                {verified ? 'Pagina citata dal blocco' : 'Fonte della parte'}
                <select
                  value={index}
                  disabled={pending || turns.length > 0}
                  onChange={(e) => setIndex(Number(e.target.value))}
                >
                  {!verified && <option value={-1}>Solo il blocco</option>}
                  {choices.map((ref, i) => (
                    <option key={i} value={i}>
                      {label(ref)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {!ai ? (
          <p>Collega ChatGPT per fare una domanda. Le annotazioni sono disponibili anche senza IA.</p>
        ) : (
          <div className={pathStyles.clarify + ' ' + styles.chat}>
            <p className="small">
              Puoi fare anche domande generali. Invii la selezione, il suo contesto e fino a quattro scambi.
              Le note restano private. Se hai un esercizio da risolvere, la domanda conta come aiuto e il
              tutor può darti indizi.
            </p>
            <div ref={log} role="log" aria-label="Conversazione sul passaggio">
              {turns.map(({ question, reply }, i) => (
                <div className={pathStyles.turn} key={i}>
                  <strong>{question}</strong>
                  <p className="prose">{reply}</p>
                </div>
              ))}
              {pending && <p role="status">Attendo la risposta…</p>}
            </div>
            {hint && <small>Indizio registrato come aiuto.</small>}
            {source && label(source) && (
              <button
                className="sourceLink"
                onClick={() => {
                  close()
                  actions.source(source)
                }}
              >
                Pagina consultata · {label(source)} <ArrowUpRight size={14} />
              </button>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="row wrap">
              {['Più semplice', 'Fammi un esempio'].map((q) => (
                <button key={q} className="secondary" disabled={pending} onClick={() => void send(q)}>
                  {q}
                </button>
              ))}
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault()
                  void send(draft.trim())
                }}
              >
                <input
                  aria-label="Domanda sul passaggio"
                  maxLength={600}
                  value={draft}
                  disabled={pending}
                  placeholder="Scrivi una domanda…"
                  onChange={(e) => setDraft(e.target.value)}
                />
                <button className="icon" aria-label="Invia domanda" disabled={pending || !draft.trim()}>
                  <SendHorizontal size={17} />
                </button>
              </form>
            </div>
          </div>
        )}
        {ai && !hint && (
          <ProposeQuestion
            key={index}
            actions={actions}
            passage={passage}
            anchor={anchor}
            source={choices[index]}
            disabled={pending}
          />
        )}
      </div>
    </Modal>
  )
}
