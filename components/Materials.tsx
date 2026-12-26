import { useRef, useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, FileText, Plus, Sparkles, UploadCloud } from 'lucide-react'
import type { Actions } from '../lib/client'
import { lookup, message } from '../lib/client'
import type { Page, SourceKind, Ref } from '../lib/types'
import { importSource, correctPage, textPages, type Suggestion } from '../lib/materials'
import { extractPDF } from '../lib/pdf'
import { Modal, Send } from './Common'
import { Annotatable } from './Annotations'
import { PdfPage } from './PdfPage'
import type { Passage } from '../lib/annotations'

export const kinds: Record<SourceKind, string> = {
  notes: 'Slides or notes',
  syllabus: 'Official syllabus',
  exam: 'Complete past exam',
  practice: 'Practice exercise',
  recalled: 'Recalled questions',
  solution: 'Instructor solution',
}

// What each type changes in the course, shown before anything is added.
const effects: Record<SourceKind, string> = {
  notes: 'Adds topics to study: a first draft with about one topic per slide or paragraph.',
  syllabus: 'Sets which topics count. Topics that are not in the syllabus are left out of your plan.',
  exam: 'Shows which of your topics came up. Adds no new topics.',
  practice: 'Shows which of your topics to practise by applying them. Adds no new topics.',
  recalled: 'Shows which of your topics to practise. Adds no new topics.',
  solution: 'Adds topics, and is used to check your answers.',
}
const guidedEffect = 'Saved with your materials. Then add it to your modules from Percorso.'

type Draft = {
  id: string
  file?: File
  pages: Page[]
  name: string
  examId: string
  heldOut: boolean
  suggestions?: Suggestion[]
  error?: string
}

const emptyDraft: Draft = { id: 'text', pages: [], name: '', examId: '', heldOut: false }

export function AddMaterial({
  actions,
  close,
  examOnly = false,
}: {
  actions: Actions
  close: () => void
  examOnly?: boolean
}) {
  const {
    book: { course },
    update,
    ai,
  } = actions
  const [kind, setKind] = useState<SourceKind>(examOnly ? 'exam' : 'notes')
  const [text, setText] = useState('')
  const [paste, setPaste] = useState(emptyDraft)
  const [pdfs, setPdfs] = useState<Draft[]>([])
  const [busy, setBusy] = useState('')
  const [skipped, setSkipped] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<Draft>()
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const isExam = ['exam', 'practice', 'recalled'].includes(kind)
  const drafts = pdfs.length ? pdfs : [paste]

  function changeKind(value: SourceKind) {
    const reset = (draft: Draft) => ({ ...draft, suggestions: undefined, heldOut: false, error: undefined })
    setKind(value)
    setPaste(reset)
    setPdfs((items) => items.map(reset))
  }

  function edit(draft: Draft, patch: Partial<Draft>) {
    const changed = { ...draft, error: undefined, ...patch }
    if (draft.file) setPdfs((items) => items.map((item) => (item.id === draft.id ? changed : item)))
    else setPaste(changed)
  }

  async function load(files: File[]) {
    if (!files.length || busy) return
    setSkipped([])
    setNotice('')
    const added: Draft[] = []
    const errors: string[] = []
    // Read one document at a time so PDF.js can release its buffers between files.
    for (const [index, file] of files.entries()) {
      if (!/\.pdf$/i.test(file.name)) {
        errors.push(file.name + ' — Only PDF files are supported.')
        continue
      }
      if (file.size > 64 * 1024 * 1024) {
        errors.push(file.name + ' — This PDF exceeds the 64 MB limit.')
        continue
      }
      const progress = examOnly
        ? 'Lettura PDF ' + (index + 1) + ' di ' + files.length
        : 'Reading PDF ' + (index + 1) + ' of ' + files.length
      try {
        setBusy(progress + '…')
        const pages = await extractPDF(file, (n, total) =>
          setBusy(progress + (examOnly ? ' · pagina ' + n + ' di ' : ' · page ' + n + ' of ') + total),
        )
        if (!pages.length) throw Error('This PDF has no pages.')
        added.push({
          id: crypto.randomUUID(),
          file,
          pages,
          name: file.name,
          examId: !pdfs.length && !added.length ? paste.examId : '',
          heldOut: paste.heldOut,
        })
      } catch (error) {
        errors.push(file.name + ' — ' + message(error))
      }
    }
    setPdfs((items) => [...items, ...added])
    setSkipped(errors)
    setBusy('')
  }

  async function submit() {
    if (busy) return
    setNotice('')
    setSkipped([])
    let changed = course
    const failed: Draft[] = []
    for (const [index, draft] of drafts.entries()) {
      const { name, file, pages, heldOut, examId, suggestions } = draft
      setBusy(
        examOnly
          ? 'Salvo gli appelli…'
          : file
            ? 'Saving PDF ' + (index + 1) + ' of ' + drafts.length + '…'
            : 'Saving material…',
      )
      try {
        const next = await importSource(
          changed,
          {
            name: name.trim() || file?.name || kinds[kind] + ' ' + (course.sources.length + 1),
            kind,
            pages,
            pdf: !!file,
            heldOut: isExam && heldOut,
            examId: kind === 'exam' ? examId : undefined,
          },
          suggestions,
        )
        if (file) {
          const res = await fetch('/api/file?id=' + encodeURIComponent(next.sources.at(-1)!.id), {
            method: 'POST',
            body: file,
          })
          if (!res.ok) throw Error('Could not save this PDF. Please try again.')
        }
        // Only include a source in subsequent duplicate checks once its PDF is saved.
        changed = next
      } catch (error) {
        failed.push({ ...draft, error: message(error) })
      }
    }
    setBusy('')
    if (changed !== course) {
      update({ course: changed })
      if (!examOnly) actions.go('Course')
    }
    if (!failed.length) close()
    else if (pdfs.length) {
      setPdfs(failed)
      const saved = drafts.length - failed.length
      if (saved) setNotice(`Added ${saved} of ${drafts.length} PDFs. Review the remaining files.`)
    } else setPaste(failed[0])
  }

  function renderDraft(draft: Draft) {
    const { file, pages, name, examId, heldOut, suggestions, error } = draft
    const flags = pages.filter((p) => p.needsAttention).length
    return (
      <div
        key={draft.id}
        className={file ? 'stack inset pdfDraft' : 'stack'}
        role="group"
        aria-label={file?.name}
      >
        {file && (
          <div className="spread">
            <span className="row">
              <FileText size={17} />
              {file.name} · {pages.length} {pages.length === 1 ? 'page' : 'pages'}
            </span>
            <button
              type="button"
              className="link"
              aria-label={'Remove ' + file.name}
              onClick={() => {
                setPdfs(pdfs.filter((item) => item.id !== draft.id))
                setNotice('')
              }}
            >
              {examOnly ? 'Rimuovi' : 'Remove'}
            </button>
          </div>
        )}
        <label>
          {examOnly ? 'Nome dell’appello' : 'Material name'}
          <input
            value={name}
            onChange={(e) => edit(draft, { name: e.target.value })}
            placeholder={examOnly ? 'Es. Reti · gennaio' : 'e.g. Week 1 notes'}
          />
        </label>
        {kind === 'exam' && (
          <label>
            {examOnly ? 'Identificativo univoco' : 'Unique exam ID'}
            <input
              placeholder={examOnly ? 'Es. 18 giugno 2025, mattina' : 'e.g. 2025-06-18, morning'}
              value={examId}
              required
              pattern=".*\S.*"
              onChange={(e) => edit(draft, { examId: e.target.value })}
            />
          </label>
        )}
        {isExam && (
          <label className="check">
            <input
              type="checkbox"
              checked={heldOut}
              onChange={(e) => edit(draft, { heldOut: e.target.checked })}
            />
            {examOnly
              ? 'Riserva per una simulazione. Escludi dallo studio e dalle statistiche.'
              : 'Set aside for a timed mock exam. Exclude from study and statistics.'}
          </label>
        )}
        {flags > 0 && (
          <p className="warning">
            {examOnly ? (
              'Testo da verificare. Dopo il salvataggio, apri il materiale per integrare le parti mancanti.'
            ) : (
              <>
                {flags} {file ? 'page' : 'paragraph'}
                {flags === 1 ? ' needs' : 's need'} attention. Open the source after saving to add missing
                details.
              </>
            )}
          </p>
        )}
        {suggestions && (
          <p>
            {suggestions.length} AI {suggestions.length === 1 ? 'suggestion' : 'suggestions'} received. You
            can edit the topics after saving.
          </p>
        )}
        {ai && !isExam && pages.some((p) => !p.needsAttention) && (
          <button className="link" type="button" onClick={() => setPreview(draft)}>
            <Sparkles size={16} />
            Suggest with ChatGPT
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    )
  }

  return (
    <Modal
      title={examOnly ? 'Carica appelli' : 'Add material'}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <fieldset className="stack materialForm" disabled={!!busy}>
          {examOnly ? (
            <p className="small">
              Carica un PDF per appello oppure incolla il testo di una prova. Usa la data o il turno per
              distinguere gli appelli.
            </p>
          ) : (
            <>
              <label>
                Material type
                <select
                  aria-describedby="kindEffect"
                  value={kind}
                  onChange={(e) => changeKind(e.target.value as SourceKind)}
                >
                  {Object.entries(kinds).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p id="kindEffect" className="small">
                {course.guided && !isExam ? guidedEffect : effects[kind]}
              </p>
            </>
          )}
          <input
            hidden
            ref={picker}
            type="file"
            multiple
            accept=".pdf,application/pdf"
            onChange={(e) => {
              void load(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className={'drop' + (drag ? ' drag' : '') + (pdfs.length ? ' compact' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              if (!busy) setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              void load(Array.from(e.dataTransfer.files))
            }}
            onClick={() => picker.current?.click()}
          >
            <UploadCloud size={pdfs.length ? 18 : 23} />
            {examOnly
              ? pdfs.length
                ? 'Aggiungi altri PDF'
                : 'Trascina o scegli i PDF'
              : pdfs.length
                ? 'Add more PDFs'
                : 'Drop PDFs here or click to browse'}
            {!pdfs.length && (
              <span className="muted small">{examOnly ? 'Fino a 64 MB per PDF' : 'Up to 64 MB each'}</span>
            )}
          </button>
          {skipped.length > 0 && (
            <div role="alert">
              {skipped.map((error, i) => (
                <div key={i}>{error}</div>
              ))}
            </div>
          )}
          {!pdfs.length && (
            <label>
              {examOnly ? 'Oppure incolla il testo dell’appello' : 'Or paste text'}
              <textarea
                rows={5}
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  edit(paste, { pages: textPages(e.target.value), suggestions: undefined })
                }}
                placeholder={examOnly ? 'Incolla qui le domande…' : 'Paste your course material here…'}
              />
            </label>
          )}
          {notice && <p role="status">{notice}</p>}
          <div className={pdfs.length > 1 ? 'stack pdfList' : 'stack'}>{drafts.map(renderDraft)}</div>
          <div className="spread wrap">
            <span className="muted small" role="status">
              {busy ||
                (examOnly
                  ? 'Salvataggio in Folio'
                  : pdfs.length > 1
                    ? pdfs.length + ' PDFs selected'
                    : 'Saved in Folio')}
            </span>
            <button className="primary" disabled={!pdfs.length && !paste.pages.length}>
              <Plus size={16} />
              {examOnly ? 'Salva appelli' : 'Add material'}
            </button>
          </div>
        </fieldset>
      </form>
      {preview && (
        <Send<Suggestion[]>
          title="Suggest topics"
          task="objectives"
          data={{
            kind,
            pages: preview.pages
              .filter((p) => !p.needsAttention)
              .slice(0, 30)
              .map((p) => ({ page: p.number, text: p.text.slice(0, 2000) })),
          }}
          apply={(suggestions) => edit(preview, { suggestions })}
          close={() => setPreview(undefined)}
        />
      )}
    </Modal>
  )
}

export function ViewSource({
  actions,
  initial,
  close,
}: {
  actions: Actions
  initial: Ref & { annotationId?: string }
  close: () => void
}) {
  const { course } = actions.book
  const source = lookup(course, initial).source
  const [number, setNumber] = useState(initial.page)
  const [value, setValue] = useState<string>()
  if (!source) return null
  const index = source.pages.findIndex((p) => p.number === number)
  const page = source.pages[index]
  if (!page) return null
  const pdf = '/api/file?id=' + encodeURIComponent(source.id) + '#page=' + number
  const questions = source.questions.filter((q) => q.page === number)
  const passage = (key: 'source' | 'pdf'): Passage => ({
    key,
    label: source.name + ' · ' + (source.pdf || source.sample ? 'p. ' : '¶ ') + number,
    location: { surface: key, sourceId: source.id, page: number },
    text: page.text,
  })
  const passages = [passage('source')]
  if (source.pdf && page.text.trim()) passages.push(passage('pdf'))
  function change(n: number) {
    setValue(undefined)
    setNumber(n)
  }
  function save() {
    actions.update({ course: correctPage(course, initial.sourceId, number, value || '') })
    setValue(undefined)
  }
  return (
    <Modal title={source.name} close={close} wide={source.pdf}>
      <div className="stack">
        <div className="spread wrap">
          <span className="muted small">
            {kinds[source.kind]}
            {source.examId ? ' · ' + source.examId : ''}
          </span>
          <div className="row">
            <button
              className="icon"
              aria-label="Previous page"
              disabled={index <= 0}
              onClick={() => change(source.pages[index - 1].number)}
            >
              <ChevronLeft size={17} />
            </button>
            <select aria-label="Source page" value={number} onChange={(e) => change(Number(e.target.value))}>
              {source.pages.map((p) => (
                <option key={p.number} value={p.number}>
                  {source.pdf || source.sample ? 'Page' : 'Paragraph'} {p.number}
                  {p.needsAttention && !p.details ? ' · Check' : ''}
                </option>
              ))}
            </select>
            <button
              className="icon"
              aria-label="Next page"
              disabled={index >= source.pages.length - 1}
              onClick={() => change(source.pages[index + 1].number)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
        <Annotatable
          actions={actions}
          passages={passages}
          key={number}
          initial={initial.page === number ? initial.annotationId : undefined}
        >
          <div className="stack">
            {source.pdf && (
              <>
                <PdfPage url={pdf} page={number} />
                <a className="link" href={pdf} target="_blank" rel="noreferrer">
                  Open original PDF <ArrowUpRight size={16} />
                </a>
              </>
            )}
            {page.text && (
              <div className="inset prose" data-passage="source">
                {page.text}
              </div>
            )}
          </div>
        </Annotatable>
        {page.needsAttention && !page.details && (
          <p className="warning">{page.reason} Grading needs readable evidence.</p>
        )}
        {page.needsAttention || page.details || value !== undefined ? (
          <>
            <label>
              Missing text or diagram details
              <textarea
                rows={3}
                value={value ?? page.details ?? ''}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <button className="secondary" disabled={!value?.trim()} onClick={save}>
              Save details
            </button>
          </>
        ) : (
          <button className="link" onClick={() => setValue('')}>
            Add page details
          </button>
        )}
        {questions.map((q, i) => (
          <div className="stack inset" key={i}>
            <strong>
              {q.topic} · {q.task}
              {q.points != null ? ' · ' + q.points + ' points' : ''}
            </strong>
            <p>{q.text}</p>
            {!q.objectiveIds.some((id) => course.objectives.some((o) => o.id === id && !o.missing)) && (
              <span className="dangerText">Missing material</span>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}
