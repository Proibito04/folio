import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FileText, ListChecks, Upload } from 'lucide-react'
import { message, request, type Actions } from '../lib/client'
import { pathObjectives, type Contents, type PathObjective, type StudyPath } from '../lib/path'
import { examPriorities } from '../lib/priority-exams'
import { textPriorities } from '../lib/priority-text'
import { applyPriorities, effectiveScope, levels, suggestedLevel, type DepthLevel } from '../lib/scope'
import { teachingPage } from '../lib/source-eligibility'
import { Modal } from './Common'
import { depthKeys, Importance, saveScope } from './Depth'
import { AddMaterial } from './Materials'
import styles from './Priorities.module.css'

interface Props {
  actions: Actions
  contents: Contents
  path: StudyPath
  busy: boolean
}

type Suggestions = ReturnType<typeof textPriorities>
interface Row {
  topic: PathObjective
  part: string
  reason: string
  score: number
  depth: DepthLevel
  selected: boolean
}

export function Priorities(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="secondary"
        aria-haspopup="dialog"
        disabled={props.busy}
        onClick={() => setOpen(true)}
      >
        <ListChecks size={17} /> Priorità d’esame
      </button>
      {open && <PriorityDialog {...props} close={() => setOpen(false)} />}
    </>
  )
}

function PriorityDialog({ actions, contents, path, busy, close }: Props & { close: () => void }) {
  const { course, id } = actions.book
  const topics = useMemo(() => pathObjectives(path), [path])
  const documents = useMemo(() => {
    const ids = new Set(
      topics.flatMap((t) => t.refs.filter((r) => teachingPage(course, r)).map((r) => r.sourceId)),
    )
    return course.sources.filter((s) => ids.has(s.id))
  }, [course, topics])
  const [papers, setPapers] = useState(false)
  const exams = useMemo(() => (papers ? examPriorities(course, path) : undefined), [papers, course, path])
  const [upload, setUpload] = useState(false)
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [ai, setAi] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [proposal, setProposal] = useState<{ rows: Row[]; unmatched: string[] }>()
  const controller = useRef<AbortController>(undefined)
  useEffect(() => () => controller.current?.abort(), [])

  function preview({ matches, unmatched }: Suggestions) {
    const suggestions = new Map(matches.map((m) => [m.id, m]))
    const rows = topics.flatMap((topic) => {
      const match = suggestions.get(topic.id)
      if (!match) return []
      const { reason, score } = match
      return [{ topic, reason, score, part: topic.part.title, depth: suggestedLevel(score), selected: true }]
    })
    setProposal({ rows, unmatched })
  }

  async function analyse() {
    setError('')
    if (exams) return preview({ matches: exams.matches, unmatched: [] })
    const sourceId = documents.length === 1 ? documents[0].id : source || undefined
    if (!ai) return preview(textPriorities(course, topics, text, sourceId))
    controller.current = new AbortController()
    const { signal } = controller.current
    setWaiting(true)
    try {
      const result = await request('path', { action: 'priorities', book: id, text, sourceId }, signal)
      if (!signal.aborted) preview(result)
    } catch (e) {
      if (!signal.aborted) setError(message(e))
    } finally {
      if (!signal.aborted) setWaiting(false)
    }
  }

  if (upload) return <AddMaterial examOnly actions={actions} close={() => setUpload(false)} />

  if (proposal) {
    const { rows, unmatched } = proposal
    const selected = rows.filter((r) => r.selected)
    const changes = selected.filter(
      (r) =>
        r.score !== course.scopes?.importance?.[r.topic.id] ||
        r.depth !== effectiveScope(course, r.topic.id).depth,
    )
    function edit(row: Row, patch: Partial<Row>) {
      setProposal({
        rows: rows.map((r) => (r === row ? { ...row, selected: true, ...patch } : r)),
        unmatched,
      })
    }
    return (
      <Modal key="review" wide title="Controlla le priorità" close={close}>
        {rows.length ? (
          <>
            <div>
              <strong>
                {rows.length === 1 ? '1 argomento abbinato' : rows.length + ' argomenti abbinati'}
              </strong>
              <p className="small">
                Modifica i punteggi o la profondità. Solo gli argomenti selezionati verranno aggiornati.
              </p>
              {Object.keys(contents).length > 0 && (
                <small>
                  Le lezioni già generate e lo storico restano salvati. Per alcuni livelli potrebbero servire
                  nuove domande.
                </small>
              )}
            </div>
            <div>
              <label className={'check ' + styles.toggle}>
                <input
                  type="checkbox"
                  checked={selected.length === rows.length}
                  onChange={(e) =>
                    setProposal({ rows: rows.map((r) => ({ ...r, selected: e.target.checked })), unmatched })
                  }
                />
                Seleziona tutti
              </label>
              {rows.map((row) => {
                const { topic, score, depth, reason, selected, part } = row
                const current = course.scopes?.importance?.[topic.id]
                return (
                  <div className={styles.row} role="group" aria-label={topic.title} key={topic.id}>
                    <label className={styles.topic}>
                      <input
                        type="checkbox"
                        checked={selected}
                        aria-label={'Applica a ' + topic.title}
                        onChange={(e) => edit(row, { selected: e.target.checked })}
                      />
                      <span>
                        <small>{part}</small>
                        <strong>{topic.title}</strong>
                        <small>{reason}</small>
                        <small>
                          Ora · {current ? current + '/10 · ' : ''}
                          {levels[effectiveScope(course, topic.id).depth]}
                        </small>
                      </span>
                    </label>
                    <label>
                      Importanza
                      <Importance
                        score={score}
                        change={(value) => edit(row, { score: value, depth: suggestedLevel(value) })}
                      />
                    </label>
                    <label>
                      Profondità
                      <select
                        value={depth}
                        onChange={(e) => edit(row, { depth: e.target.value as DepthLevel })}
                      >
                        {depthKeys.map((key) => (
                          <option key={key} value={key}>
                            {levels[key]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <p role="status">
            {papers
              ? 'Non ho trovato domande collegate agli argomenti del percorso. Controlla il testo degli appelli o inserisci le tue indicazioni.'
              : 'Nessuna corrispondenza. Prova con il nome dell’argomento, le pagine del documento e un punteggio da 1 a 10.'}
          </p>
        )}
        {!papers && documents.length > 1 && !source && (!rows.length || unmatched.length > 0) && (
          <p className="warning">
            Se il testo indica le pagine, torna indietro e scegli il documento di riferimento.
          </p>
        )}
        {!!unmatched.length && (
          <details>
            <summary>Indicazioni senza corrispondenza · {unmatched.length}</summary>
            {unmatched.map((line, i) => (
              <p className="small" key={i}>
                {line}
              </p>
            ))}
          </details>
        )}
        <div className={'spread wrap ' + styles.footer}>
          <button className="link" onClick={() => setProposal(undefined)}>
            Indietro
          </button>
          <div className="row wrap">
            <button className="secondary" onClick={close}>
              Annulla
            </button>
            {!!rows.length && (
              <button
                className="primary"
                disabled={!changes.length || busy || actions.saveStatus !== 'saved'}
                onClick={() => {
                  saveScope({ actions, contents }, (latest) => applyPriorities(latest, contents, changes))
                  close()
                }}
              >
                <Check size={17} /> Approva · {changes.length}
              </button>
            )}
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="Priorità d’esame" close={close}>
      <div className={styles.sources}>
        <button
          aria-pressed={!papers}
          disabled={waiting}
          onClick={() => {
            setPapers(false)
            setError('')
          }}
        >
          Testo libero
        </button>
        <button
          aria-pressed={papers}
          disabled={waiting}
          onClick={() => {
            setPapers(true)
            setError('')
          }}
        >
          Esami caricati
        </button>
      </div>
      {exams ? (
        <div className="stack">
          <div>
            <strong>
              {exams.total === 0
                ? 'Nessun appello utilizzabile'
                : exams.total === 1
                  ? '1 appello disponibile'
                  : exams.total + ' appelli disponibili'}
            </strong>
            <p className="small">
              Il punteggio indica in quanti appelli compare l’argomento. Per esempio, 4 su 5 vale 8/10. Le
              simulazioni riservate sono escluse.
            </p>
          </div>
          <button className="link" onClick={() => setUpload(true)}>
            <Upload size={16} /> Carica appelli
          </button>
        </div>
      ) : (
        <>
          {documents.length > 1 ? (
            <label>
              Documento di riferimento
              <select value={source} disabled={waiting} onChange={(e) => setSource(e.target.value)}>
                <option value="">Tutto il percorso · solo per nome</option>
                {documents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {!source && <small>Per usare i numeri di pagina, scegli il documento.</small>}
            </label>
          ) : (
            documents.length === 1 && (
              <div className="row small muted">
                <FileText size={16} />
                {documents[0].name}
              </div>
            )
          )}
          <label>
            Indicazioni di studio
            <textarea
              rows={6}
              maxLength={30000}
              value={text}
              disabled={waiting}
              placeholder={
                'Incolla un testo o una tabella, per esempio\n80–86  Security Association  10/10\n45–51  GRE  7/10\nPer IKE basta un ripasso concettuale.'
              }
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {actions.ai && path.consent && (
            <label className={'check ' + styles.toggle}>
              <input
                type="checkbox"
                checked={ai}
                disabled={waiting}
                onChange={(e) => setAi(e.target.checked)}
              />
              <span>
                Interpreta con ChatGPT
                <small>
                  Per frasi e sinonimi, invia il testo e gli argomenti del percorso a OpenAI. Altrimenti
                  l’analisi resta locale.
                </small>
              </span>
            </label>
          )}
        </>
      )}
      <div className={styles.legend}>
        <span>
          <strong>1–6</strong> Solo concetti
        </span>
        <span>
          <strong>7–8</strong> Da esame
        </span>
        <span>
          <strong>9–10</strong> Approfondito
        </span>
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="row end wrap">
        <button className="secondary" onClick={close}>
          Annulla
        </button>
        <button
          className="primary"
          disabled={
            busy || waiting || actions.saveStatus !== 'saved' || (exams ? !exams.total : !text.trim())
          }
          onClick={() => void analyse()}
        >
          {waiting ? 'Analisi in corso…' : 'Vedi proposta'}
        </button>
      </div>
    </Modal>
  )
}
