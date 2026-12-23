import { useState, useRef, useEffect, type ReactNode } from 'react'
import { Highlighter, NotebookPen, Pencil, Sparkles, Trash2, X } from 'lucide-react'
import { lookup, message, request, type Actions } from '../lib/client'
import {
  anchorAt,
  attached,
  colours,
  lessonPassages,
  samePassage,
  type Anchor,
  type Annotation,
  type Colour,
  type Passage,
} from '../lib/annotations'
import type { Contents, StudyPath } from '../lib/path'
import { paintNotes, selected } from './annotation-ranges'
import { Modal } from './Common'
import { SelectionChat } from './SelectionChat'
import { selectionPage } from '../lib/selection'
import styles from './Annotations.module.css'

type Selection = { passage: Passage; anchor: Anchor }

function lastColour(): Colour {
  try {
    const colour = localStorage.getItem('folio-highlighter')
    if (colour && Object.hasOwn(colours, colour)) return colour as Colour
  } catch {}
  return 'yellow'
}

// Apply against the latest copy to keep a concurrent answer or clock save.
// Full workspace revisions protect notes from writes by another tab.
function write(actions: Actions, before?: Annotation, after?: Annotation) {
  actions.update(({ course }) => {
    const notes = course.annotations ?? []
    if (before && !notes.includes(before)) return
    const next = notes.filter((n) => n !== before)
    if (after) next.push(after)
    return { course: { ...course, annotations: next } }
  })
}

function Editor({
  actions,
  selection,
  editing,
  close,
}: {
  actions: Actions
  selection?: Selection
  editing?: Annotation
  close: () => void
}) {
  const [colour, setColour] = useState(editing?.colour ?? lastColour)
  const [note, setNote] = useState(editing?.note ?? '')
  const [moving, setMoving] = useState<Annotation>()
  const [confirm, setConfirm] = useState(false)
  const anchor = selection?.anchor ?? editing!.anchor
  const label = selection?.passage.label ?? editing!.label
  function save() {
    write(actions, editing ?? moving, {
      id: editing?.id ?? moving?.id ?? crypto.randomUUID(),
      anchor,
      label: label.slice(0, 500),
      colour,
      note: note.trim(),
    })
    try {
      localStorage.setItem('folio-highlighter', colour)
    } catch {}
    close()
  }
  const notes = actions.book.course.annotations ?? []
  return (
    <Modal
      title={editing ? 'Modifica annotazione' : anchor.quote ? 'Evidenzia' : 'Nota di pagina'}
      close={close}
    >
      <div className="stack" lang="it">
        <small>{label}</small>
        {anchor.quote && (
          <blockquote className={styles.quote} data-colour={colour}>
            {anchor.quote}
          </blockquote>
        )}
        {!editing && notes.length > 0 && (
          <details>
            <summary>Ricollega una nota esistente</summary>
            <select
              aria-label="Nota da ricollegare"
              value={moving?.id ?? ''}
              onChange={(event) => {
                const item = notes.find((n) => n.id === event.target.value)
                setMoving(item)
                setNote(item?.note ?? '')
                setColour(item?.colour ?? lastColour())
              }}
            >
              <option value="">Crea una nuova nota</option>
              {notes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label} · {(n.note || n.anchor.quote).slice(0, 70)}
                </option>
              ))}
            </select>
          </details>
        )}
        <div className="row wrap" role="group" aria-label="Colore">
          {(Object.keys(colours) as Colour[]).map((c) => (
            <button
              key={c}
              className={styles.swatch}
              aria-pressed={colour === c}
              data-colour={c}
              onClick={() => setColour(c)}
            >
              {colours[c]}
            </button>
          ))}
        </div>
        <label>
          Nota privata
          <textarea value={note} rows={3} maxLength={3000} onChange={(e) => setNote(e.target.value)} />
          <small>Resta nel corso. Folio non la invia all’IA.</small>
        </label>
        <div className="spread wrap">
          {editing ? (
            <button
              className="link dangerText"
              onClick={() => {
                if (!confirm) return setConfirm(true)
                write(actions, editing)
                close()
              }}
            >
              <Trash2 size={16} />
              {confirm ? 'Conferma eliminazione' : 'Elimina'}
            </button>
          ) : (
            <button className="link" onClick={close}>
              Annulla
            </button>
          )}
          <button className="primary" disabled={!anchor.quote && !note.trim()} onClick={save}>
            {moving ? 'Sposta qui' : 'Salva annotazione'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Notes({
  notes,
  actions,
  open,
  stale,
  courseIndex = false,
}: {
  notes: Annotation[]
  actions: Actions
  open: (note: Annotation) => void
  stale: (note: Annotation) => boolean
  courseIndex?: boolean
}) {
  const [editing, setEditing] = useState<Annotation>()
  if (!notes.length) return null
  return (
    <details className={styles.notes}>
      <summary>Annotazioni ({notes.length})</summary>
      {notes.map((n) => (
        <div key={n.id} className={styles.note}>
          <div className="spread wrap">
            <small>
              {n.label} · {colours[n.colour]}
            </small>
            <button className="link" onClick={() => setEditing(n)}>
              <Pencil size={14} /> Modifica
            </button>
          </div>
          {n.anchor.quote && (
            <blockquote className={styles.quote} data-colour={n.colour}>
              {n.anchor.quote}
            </blockquote>
          )}
          {n.note && <p className="prose">{n.note}</p>}
          {stale(n) ? (
            <small>Da ricollegare. Seleziona un nuovo passaggio e scegli “Ricollega”.</small>
          ) : (
            (n.anchor.quote || courseIndex) && (
              <button className="link" onClick={() => open(n)}>
                {n.anchor.quote ? 'Vai al passaggio' : 'Vai alla pagina'}
              </button>
            )
          )}
        </div>
      ))}
      {editing && <Editor actions={actions} editing={editing} close={() => setEditing(undefined)} />}
    </details>
  )
}

function KeyboardSelect({
  passages,
  pick,
  close,
}: {
  passages: Passage[]
  pick: (selection: Selection) => void
  close: () => void
}) {
  const [key, setKey] = useState(passages[0].key)
  const passage = passages.find((p) => p.key === key)!
  const field = useRef<HTMLTextAreaElement>(null)
  const [error, setError] = useState('')
  function choose() {
    const { selectionStart, selectionEnd } = field.current!
    const anchor = anchorAt(passage, selectionStart, selectionEnd)
    if (!anchor.quote.trim() || anchor.quote.length > 4000)
      return setError('Seleziona da 1 a 4000 caratteri.')
    pick({ passage, anchor })
  }
  return (
    <Modal title="Seleziona testo" close={close}>
      {passages.length > 1 && (
        <select aria-label="Blocco" value={key} onChange={(e) => setKey(e.target.value)}>
          {passages.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      )}
      <label>
        Seleziona il passaggio con Maiusc e le frecce.
        <textarea
          aria-readonly="true"
          onBeforeInput={(e) => e.preventDefault()}
          onChange={() => {}}
          ref={field}
          key={key}
          value={passage.text}
          rows={8}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" onClick={choose}>
        Usa selezione
      </button>
    </Modal>
  )
}

function jump(range: Range) {
  const element = range.startContainer.parentElement
  const disclosure = element?.closest('details')
  if (disclosure) disclosure.open = true
  element?.scrollIntoView({ block: 'center', inline: 'center' })
  // A paragraph or a zoomed PDF run can be wider/taller than its viewport.
  // Align the first line itself in each scrollable ancestor.
  for (let box = element; box; box = box.parentElement) {
    const rect = range.getClientRects()[0]
    if (!rect) break
    const bounds = box.getBoundingClientRect()
    const style = getComputedStyle(box)
    if (box.scrollWidth > box.clientWidth && /scroll|auto/.test(style.overflowX))
      box.scrollLeft += rect.x - bounds.x - box.clientWidth / 3
    if (box.scrollHeight > box.clientHeight && /scroll|auto/.test(style.overflowY))
      box.scrollTop += rect.y - bounds.y - box.clientHeight / 3
  }
  const first = range.getClientRects()[0]
  if (first && !element?.closest('dialog')) window.scrollBy(0, first.y - window.innerHeight / 3)
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

export function Annotatable({
  actions,
  passages,
  children,
  initial,
}: {
  actions: Actions
  passages: Passage[]
  children: ReactNode
  initial?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<Selection>()
  const [edit, setEdit] = useState<Selection>()
  const [chat, setChat] = useState<Selection>()
  const [keyboard, setKeyboard] = useState(false)
  const [picked, setPicked] = useState<Selection>()
  const [error, setError] = useState('')
  const ranges = useRef(new Map<string, Range>())
  const pending = useRef(initial)
  const notes = actions.book.course.annotations
  const visible = (notes ?? []).filter((n) =>
    passages.some((p) => samePassage(n.anchor.location, p.location)),
  )
  const texts = passages.filter((p) => p.text.trim() && p.location.surface !== 'pdf')
  useEffect(() => {
    const panel = root.current!
    let painted: ReturnType<typeof paintNotes> | undefined
    function paint() {
      painted?.clear()
      painted = paintNotes(panel, passages, notes ?? [])
      ranges.current = painted.ranges
      const range = pending.current && ranges.current.get(pending.current)
      if (range) {
        const target = notes?.find((n) => n.id === pending.current)
        const waitingForPdf =
          target?.anchor.location.surface === 'pdf' &&
          !range.startContainer.parentElement?.closest('[data-passage="pdf"]')
        if (!waitingForPdf) pending.current = undefined
        jump(range)
      }
    }
    paint()
    // The PDF text layer is built asynchronously under its own host.
    const host = panel.querySelector('[data-pdf-host]')
    const observer = new MutationObserver(paint)
    if (host) observer.observe(host, { childList: true })
    return () => {
      observer.disconnect()
      painted?.clear()
    }
  }, [notes, passages])
  useEffect(() => {
    const change = () => setSelection(root.current ? selected(root.current, passages) : undefined)
    document.addEventListener('selectionchange', change)
    return () => document.removeEventListener('selectionchange', change)
  }, [passages])
  function choose(pick: Selection) {
    setPicked(pick)
    setKeyboard(false)
  }
  const dismiss = () => {
    document.getSelection()?.removeAllRanges()
    setSelection(undefined)
    setPicked(undefined)
  }
  const active = picked ?? selection
  return (
    <div className={styles.surface} lang="it">
      <div className="spread wrap">
        {texts.length ? (
          <button className="link" onClick={() => setKeyboard(true)}>
            <Highlighter size={16} /> Seleziona testo
          </button>
        ) : (
          passages.length > 0 && (
            <div>
              <p className="small">Questa pagina non ha testo selezionabile.</p>
              <button
                className="link"
                onClick={() => setEdit({ passage: passages[0], anchor: anchorAt(passages[0], 0, 0) })}
              >
                <NotebookPen size={16} /> Nota di pagina
              </button>
            </div>
          )
        )}
        {actions.saveStatus === 'error' && (
          <p role="alert">Modifiche non salvate. Controlla lo stato del corso prima di chiudere.</p>
        )}
      </div>
      <Notes
        actions={actions}
        notes={visible}
        stale={(n) => !passages.some((p) => attached(n.anchor, p))}
        open={(n) => {
          const range = ranges.current.get(n.id)
          if (range) jump(range)
          else setError('Selezione non disponibile. Ricollega la nota al testo.')
        }}
      />
      {error && <p role="alert">{error}</p>}
      <div ref={root}>{children}</div>
      {active && !edit && !chat && !keyboard && (
        <div
          className={styles.toolbar}
          onMouseDown={(e) => e.preventDefault()}
          role="group"
          aria-label="Testo selezionato"
        >
          {active.anchor.quote.length > 4000 ? (
            <small>Seleziona al massimo 4000 caratteri.</small>
          ) : (
            <>
              <button
                autoFocus={!!picked}
                className="primary"
                onClick={() => {
                  setEdit(active)
                  dismiss()
                }}
              >
                <Highlighter size={15} /> Evidenzia
              </button>
              {(active.anchor.location.surface === 'lesson' ||
                selectionPage(actions.book.course, active.anchor.location)) && (
                <button
                  className="secondary"
                  onClick={() => {
                    setChat(active)
                    dismiss()
                  }}
                >
                  <Sparkles size={15} /> Chiedi
                </button>
              )}
            </>
          )}
          <button className="icon" aria-label="Annulla selezione" onClick={dismiss}>
            <X size={17} />
          </button>
        </div>
      )}
      {keyboard && <KeyboardSelect passages={texts} pick={choose} close={() => setKeyboard(false)} />}
      {chat && <SelectionChat actions={actions} selection={chat} close={() => setChat(undefined)} />}
      {edit && <Editor actions={actions} selection={edit} close={() => setEdit(undefined)} />}
    </div>
  )
}

export function AnnotationIndex({ actions }: { actions: Actions }) {
  const { course, id } = actions.book
  const [preview, setPreview] = useState<{ passage: Passage; initial: string }>()
  const [error, setError] = useState('')
  const open = async (note: Annotation) => {
    const location = note.anchor.location
    if (location.surface !== 'lesson') {
      const target = { sourceId: location.sourceId, page: location.page, annotationId: note.id }
      return actions.source(target)
    }
    setError('')
    try {
      const data: { path: StudyPath; contents: Contents } = await request(
        'path?book=' + encodeURIComponent(id),
      )
      const part = data.path.modules.flatMap((m) => m.parts).find((p) => p.id === location.partId)
      const lesson = data.contents[location.partId]?.lesson
      const passage = part && lesson && lessonPassages(part, lesson).find((p) => attached(note.anchor, p))
      if (passage) setPreview({ passage, initial: note.id })
      else setError('Testo cambiato. Seleziona il nuovo passaggio e ricollega la nota.')
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <>
      <Notes
        courseIndex
        actions={actions}
        notes={course.annotations ?? []}
        open={open}
        stale={(n) => {
          const target = n.anchor.location
          if (target.surface === 'lesson') return !course.guided
          const { page } = lookup(course, target)
          return (
            !page || !attached(n.anchor, { key: 'source', label: n.label, text: page.text, location: target })
          )
        }}
      />
      {error && <p role="alert">{error}</p>}
      {preview && (
        <Modal title={preview.passage.label} close={() => setPreview(undefined)}>
          <Annotatable actions={actions} passages={[preview.passage]} initial={preview.initial}>
            <div className="prose" data-passage={preview.passage.key}>
              {preview.passage.text}
            </div>
          </Annotatable>
        </Modal>
      )}
    </>
  )
}
