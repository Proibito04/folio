import { useEffect, useRef, useState } from 'react'
import { Download as Icon } from 'lucide-react'
import { message, type Actions } from '../lib/client'
import type { Contents, PathModule } from '../lib/path'
import { Modal } from './Common'
import styles from './Download.module.css'

async function savePdf(url: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: 'no-store', signal })
  if (response.headers.get('content-type') !== 'application/pdf') {
    const { error } = await response.json().catch(() => ({}))
    throw Error(error || 'Il PDF non è stato creato. Riprova.')
  }
  const name = /filename\*=UTF-8''(.+)$/.exec(response.headers.get('content-disposition') ?? '')?.[1]
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await response.blob())
  link.download = name ? decodeURIComponent(name) : 'Folio.pdf'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export function DownloadLessons({
  actions,
  lectures,
  contents,
  initial,
  close,
}: {
  actions: Actions
  lectures: { title: string; sections: PathModule[] }[]
  contents: Contents
  /** The module it was opened from. Without one, every ready module is selected. */
  initial?: string
  close: () => void
}) {
  const ready = lectures
    .map((l) => ({
      ...l,
      sections: l.sections.filter((m) => m.parts.some((p) => contents[p.id])),
    }))
    .filter((l) => l.sections.length)
  const ids = ready.flatMap((l) => l.sections.map((m) => m.id))
  const [selected, setSelected] = useState(initial ? [initial] : ids)
  const [exercises, setExercises] = useState(true)
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState('')
  const request = useRef<AbortController>(undefined)
  useEffect(() => () => request.current?.abort(), [])
  async function download() {
    const { signal } = (request.current = new AbortController())
    setState('busy')
    setError('')
    const params = new URLSearchParams({ book: actions.book.id })
    for (const id of ids) if (selected.includes(id)) params.append('module', id)
    if (exercises) params.set('exercises', '1')
    try {
      await savePdf('/api/pdf?' + params, signal)
      setState('done')
    } catch (e) {
      if (signal.aborted) return
      setError(message(e))
      setState('idle')
    }
  }
  function choose(next: string[]) {
    setSelected(next)
    setState('idle')
  }
  const busy = state === 'busy'
  return (
    <Modal title="Scarica in PDF" close={close}>
      <div className="stack" lang="it">
        <p>Per studiare senza connessione o stampare. Trovi solo i moduli già generati.</p>
        <fieldset className={styles.modules} disabled={busy}>
          <legend className="spread">
            Moduli
            {ids.length > 1 && (
              <button className="link" onClick={() => choose(selected.length === ids.length ? [] : ids)}>
                {selected.length === ids.length ? 'Deseleziona tutti' : 'Seleziona tutti'}
              </button>
            )}
          </legend>
          {ready.map(({ title, sections }) => (
            <div key={sections[0].id}>
              {(sections.length > 1 || title !== sections[0].title) && <small>{title}</small>}
              {sections.map((m) => (
                <label key={m.id} className="check">
                  <input
                    type="checkbox"
                    checked={selected.includes(m.id)}
                    onChange={(e) =>
                      choose(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))
                    }
                  />
                  {m.title}
                </label>
              ))}
            </div>
          ))}
        </fieldset>
        <label className="check">
          <input
            type="checkbox"
            checked={exercises}
            disabled={busy}
            onChange={(e) => {
              setExercises(e.target.checked)
              setState('idle')
            }}
          />
          Includi esercizi, con le soluzioni in fondo
        </label>
        {exercises && (
          <p className="small">
            Le domande riservate ai ripassi restano fuori, così le trovi nuove. Le risposte date su carta non
            contano nei progressi.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row end wrap">
          <span role="status" className="small">
            {busy ? 'Impagino le lezioni…' : state === 'done' ? 'PDF scaricato.' : ''}
          </span>
          <button className="primary" disabled={busy || !selected.length} onClick={() => void download()}>
            <Icon size={17} />
            {busy ? 'Preparo il PDF…' : 'Scarica'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
