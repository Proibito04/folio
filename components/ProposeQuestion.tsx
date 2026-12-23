import { useEffect, useRef, useState } from 'react'
import { message, request, type Actions } from '../lib/client'
import type { Anchor, Passage } from '../lib/annotations'
import { stageLabels, type ChoiceStage } from '../lib/choices'
import { effectiveScope, levels } from '../lib/scope'
import type { Ref } from '../lib/types'

interface PreviewItem {
  stage: ChoiceStage
  question: string
  options: string[]
}

interface Proposal extends PreviewItem {
  id: string
  context?: string
  followUps: PreviewItem[]
}

export function ProposeQuestion({
  actions,
  passage,
  anchor,
  source,
  disabled,
}: {
  actions: Actions
  passage: Passage
  anchor: Anchor
  source?: Ref
  disabled: boolean
}) {
  const { course, id } = actions.book
  const ref = anchor.location.surface === 'lesson' ? source : anchor.location
  const choices = course.objectives.filter(
    (o) =>
      o.guided &&
      (!passage.objectiveId || o.id === passage.objectiveId) &&
      o.refs.some((r) => r.page === ref?.page && r.sourceId === ref.sourceId),
  )
  const [selected, setSelected] = useState(choices[0]?.id)
  const [proposal, setProposal] = useState<Proposal>()
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const objective = choices.find((o) => o.id === selected)
  if (!objective) return null
  const objectiveId = objective.id
  async function send(action: 'propose' | 'approve' | 'discard') {
    if (controller.current || disabled || saved) return
    const sending = new AbortController()
    controller.current = sending
    setBusy(true)
    setError('')
    try {
      const result = await request(
        'selection',
        { book: id, action, anchor, ref: source, objectiveId, proposal: proposal?.id },
        sending.signal,
      )
      if (sending.signal.aborted) return
      if (result.saved) {
        setSaved(true)
        window.dispatchEvent(new Event('folio-reserve-added'))
      } else setProposal(result.discarded ? undefined : result.proposal)
    } catch (problem) {
      if (!sending.signal.aborted) setError(message(problem))
    } finally {
      controller.current = null
      if (!sending.signal.aborted) setBusy(false)
    }
  }
  return (
    <details>
      <summary>Interrogami su questo · sperimentale</summary>
      {saved ? (
        <p role="status">Domanda salvata per un prossimo ripasso.</p>
      ) : (
        <div className="stack">
          <p className="small">
            Il modello della selezione prepara tre quesiti di difficoltà crescente in un solo esercizio da un
            minuto. Solo le proposte che approvi entrano nel ripasso.
          </p>
          {choices.length > 1 ? (
            <label>
              Argomento
              <select
                disabled={busy || !!proposal}
                value={objectiveId}
                onChange={(e) => setSelected(e.target.value)}
              >
                {choices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <strong>{objective.title}</strong>
          )}
          <small>{levels[effectiveScope(course, objectiveId).depth]}</small>
          {proposal && (
            <div className="inset stack">
              {proposal.context && <p>{proposal.context}</p>}
              {[proposal, ...proposal.followUps].map((item, index) => (
                <div key={item.stage} role="group" aria-label={`Quesito ${index + 1} di 3`}>
                  <small>
                    {index + 1} · {stageLabels[item.stage]}
                  </small>
                  <strong>{item.question}</strong>
                  <ul>
                    {item.options.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="row wrap">
            <button
              className="secondary"
              disabled={busy || disabled}
              onClick={() => void send(proposal ? 'approve' : 'propose')}
            >
              {busy ? 'Attendi…' : proposal ? 'Approva per il ripasso' : 'Proponi una domanda'}
            </button>
            {proposal && (
              <button className="link" disabled={busy || disabled} onClick={() => void send('discard')}>
                Scarta
              </button>
            )}
          </div>
        </div>
      )}
    </details>
  )
}
