import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, FileText, X, Sparkles } from 'lucide-react'
import { lookup, message, request } from '../lib/client'
import type { Actions } from '../lib/client'
import type { Ref } from '../lib/types'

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
  useEffect(() => {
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

export function Send<T>({
  title,
  task,
  data,
  close,
  apply,
}: {
  title: string
  task: 'objectives' | 'lesson' | 'feedback' | 'clarify'
  data: unknown
  close: () => void
  apply: (value: T) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = JSON.stringify(data, null, 2)
  async function send() {
    try {
      setBusy(true)
      const result = await request('ai', { task, input, consent: true })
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
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={busy} onClick={send}>
          <Sparkles size={16} />
          {busy ? 'Working…' : 'Send to ChatGPT'}
        </button>
      </div>
    </Modal>
  )
}
