import { useState } from 'react'
import { Flag, Pencil, SlidersHorizontal, Undo2 } from 'lucide-react'
import type { Actions } from '../lib/client'
import type { Contents, PathObjective, PathPart } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { questionStep, reconcilePlan } from '../lib/session'
import {
  changeScope,
  changeTopic,
  compatibleAttempt,
  detailNames,
  levels,
  missingObjectives,
  previewScope,
  reportError,
  scopedContents,
  standardScope,
  suggestedDetail,
  suggestedLevel,
  suggestDepth,
  undoScope,
  type DepthLevel,
  type Detail,
  type Scope,
} from '../lib/scope'
import type { Course } from '../lib/types'
import { Modal } from './Common'
import styles from './Depth.module.css'

interface Editor {
  actions: Actions
  contents: Contents
}

export function saveScope({ actions, contents }: Editor, apply: (course: Course) => Course) {
  actions.update((latest) => {
    if (latest.id !== actions.book.id) return
    const course = apply(latest.course)
    return { course, place: latest.place && reconcilePlan(course, latest.place, contents) }
  })
}

export function UndoScope(props: Editor) {
  const undo = props.actions.book.course.scopes?.undo
  if (!undo) return null
  return (
    <div className={'inset spread wrap small ' + styles.notice}>
      <span role="status">Aggiornato · {undo.label}</span>
      <button className="link" onClick={() => saveScope(props, undoScope)}>
        <Undo2 size={16} /> Annulla
      </button>
    </div>
  )
}

function Preview({ title, scope }: { title: string; scope: Scope }) {
  const [outcome, optional] = previewScope(title, scope)
  return (
    <div aria-live="polite" className={'inset ' + styles.preview}>
      <strong>{outcome}</strong>
      <p className="small">{optional}</p>
    </div>
  )
}

function Outcome({ value, change }: { value: string; change: (text: string) => void }) {
  return (
    <label>
      Obiettivo o eccezione facoltativa
      <input
        maxLength={200}
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder="Es. spiegare lo scopo di ISO 27001"
      />
    </label>
  )
}

const detailKeys = Object.keys(detailNames) as Detail[]
export const depthKeys = Object.keys(levels) as DepthLevel[]
export function Importance({
  score,
  change,
  optional,
}: {
  score?: number
  change: (score: number) => void
  optional?: boolean
}) {
  return (
    <select value={score ?? ''} onChange={(e) => change(Number(e.target.value))}>
      {optional && <option value="">Non impostata</option>}
      {Array.from({ length: 10 }, (_, i) => (
        <option key={i} value={i + 1}>
          {i + 1}/10
        </option>
      ))}
    </select>
  )
}
const withDetail = (scope: Scope, detail: Detail, enabled: boolean): Scope => ({
  ...scope,
  excluded: enabled ? [...new Set([...scope.excluded, detail])] : scope.excluded.filter((d) => d !== detail),
})

interface DepthProps extends Editor {
  part: PathPart
  objective?: PathObjective
  replace?: (objectiveId: string) => void
  busy?: boolean
}

export function Depth(props: DepthProps) {
  const { actions, part, objective, contents, replace, busy } = props
  const { course } = actions.book
  const [trigger, setTrigger] = useState<HTMLButtonElement>()
  const preset = course.scopes?.parts[part.id] ?? standardScope
  const pref = objective && course.scopes?.objectives[objective.id]
  const scope = pref ?? (objective ? standardScope : preset)
  const score = objective && course.scopes?.importance?.[objective.id]
  const level = levels[scope.depth]
  const custom = pref?.explicit || scope.depth !== preset.depth
  const target = objective ?? part
  const missing = objective && missingObjectives(course, part, contents).some((o) => o.id === objective.id)
  const prior = objective && course.attempts.filter((a) => a.objectiveId === objective.id)
  const baseline = pref && prior?.length && !prior.some((a) => compatibleAttempt(course, a))
  const check =
    baseline &&
    scopedContents(course, contents)[part.id]?.exercises.find(
      (e) =>
        e.objectiveId === target.id &&
        e.purpose !== 'reserve' &&
        (e.seconds ?? 60) <= 60 &&
        (e.type === 'choice' || (e.type === 'cloze' && e.gaps.length === 1)),
    )
  return (
    <>
      <button
        className={objective ? styles.topic : 'link ' + styles.preset}
        aria-haspopup="dialog"
        aria-label={
          'Profondità ' + target.title + ' · ' + level + (score ? ' · Importanza ' + score + '/10' : '')
        }
        title={
          objective
            ? (custom ? 'Profondità personalizzata' : 'Profondità della parte') + ' · ' + level
            : 'Modifica la profondità predefinita della parte'
        }
        onClick={(event) => setTrigger(event.currentTarget)}
      >
        {objective ? (
          <>
            <span className={styles.label}>
              <span>{objective.title}</span>
              {(custom || score) && (
                <span className={styles.override}>
                  {score ? score + '/10 · ' : ''}
                  {level}
                </span>
              )}
            </span>
            <Pencil size={13} />
          </>
        ) : (
          <>
            <SlidersHorizontal size={15} />
            Profondità · {level}
          </>
        )}
      </button>
      {!!baseline && (
        <small>
          Serve una breve verifica sul nuovo obiettivo.
          {!!check && (
            <button
              className="link"
              disabled={actions.saveStatus !== 'saved'}
              onClick={() => {
                actions.update((latest) =>
                  latest.place
                    ? undefined
                    : {
                        place: {
                          id: crypto.randomUUID(),
                          kind: 'study',
                          parts: [part.id],
                          exercises: [check.id],
                          step: 0,
                          seconds: 0,
                          minutes: 1,
                          startedAt: Date.now(),
                          timing: {},
                          remaining: true,
                          plan: [
                            {
                              ...questionStep(check, part.id),
                              phase: 'practice',
                              seconds: check.seconds ?? 60,
                            },
                          ],
                        },
                      },
                )
              }}
            >
              Verifica di partenza · 1 min
            </button>
          )}
        </small>
      )}
      {missing && (
        <small>
          Manca una domanda adatta.{' '}
          {busy || !replace ? (
            'Sostituzione in attesa.'
          ) : (
            <button
              className="link"
              disabled={actions.saveStatus !== 'saved'}
              onClick={() => replace(target.id)}
            >
              Genera una sostituzione
            </button>
          )}
        </small>
      )}
      {trigger && (
        <DepthDialog
          {...props}
          initial={scope}
          close={() => {
            setTrigger(undefined)
            requestAnimationFrame(() => trigger.focus({ preventScroll: true }))
          }}
        />
      )}
    </>
  )
}

function DepthDialog({ initial, close, ...props }: DepthProps & { initial: Scope; close: () => void }) {
  const { actions, part, objective, contents } = props
  const { course } = actions.book
  const target = objective ?? part
  const [scope, setScope] = useState<Scope>({
    depth: initial.depth,
    required: initial.required,
    excluded: initial.excluded,
  })
  const inherited = course.scopes?.parts[part.id] ?? standardScope
  const originalScore = objective && course.scopes?.importance?.[objective.id]
  const [score, setScore] = useState(originalScore)
  const followsPart =
    !!objective && !course.scopes?.objectives[objective.id]?.explicit && initial.depth === inherited.depth
  const [inherit, setInherit] = useState(followsPart)
  const suggestion = objective && suggestDepth(course, objective)
  const remap =
    objective &&
    !course.scopes?.objectives[objective.id] &&
    Object.entries(course.scopes?.objectives ?? {}).find(
      ([id, pref]) =>
        id !== objective.id &&
        !part.objectives.some((o) => o.id === id) &&
        !course.objectives.some((o) => o.id === id) &&
        pref.explicit &&
        (pref.title === objective.title ||
          pref.refs.some((ref) =>
            objective.refs.some((r) => r.sourceId === ref.sourceId && r.page === ref.page),
          )),
    )?.[1]
  function choose({ depth, excluded, required }: Scope) {
    setScope({ depth, excluded, required })
    setInherit(false)
  }
  return (
    <Modal title="Profondità" close={close}>
      <strong>{target.title}</strong>
      {!objective && (
        <p className="small">Vale per gli argomenti di questa parte. Le scelte personali restano.</p>
      )}
      {remap && (
        <p className="small">
          Hai già impostato «{remap.title}» su {levels[remap.depth]}.
          <button className="link" onClick={() => choose(remap)}>
            Riprendi questa scelta
          </button>
        </p>
      )}
      {suggestion && (
        <div className="inset">
          <small>
            {suggestion.name} · p. {suggestion.ref.page} · {suggestion.text}
          </small>
          <button className="link" onClick={() => choose({ ...scope, depth: suggestion.depth })}>
            Accetta il suggerimento · {levels[suggestion.depth]}
          </button>
        </div>
      )}
      {objective && (
        <label>
          Importanza all’esame
          <Importance
            score={score}
            optional
            change={(value) => {
              setScore(value || undefined)
              if (value && suggestedLevel(value) !== scope.depth)
                choose({ ...scope, depth: suggestedLevel(value) })
            }}
          />
          <small>Il punteggio suggerisce la profondità. Puoi cambiarla qui sotto.</small>
        </label>
      )}
      <label>
        Livello
        <select
          value={inherit ? 'inherit' : scope.depth}
          onChange={(e) => {
            if (e.target.value === 'inherit') {
              setScope(inherited)
              setInherit(true)
            } else choose({ ...scope, depth: e.target.value as DepthLevel })
          }}
        >
          {objective && <option value="inherit">Come la parte · {levels[inherited.depth]}</option>}
          {depthKeys.map((d) => (
            <option key={d} value={d}>
              {levels[d]}
            </option>
          ))}
        </select>
      </label>
      {scope.depth !== 'concept' && (
        <fieldset className={styles.details}>
          <legend>Non chiedermi</legend>
          {detailKeys.map((d) => (
            <label key={d}>
              <input
                type="checkbox"
                checked={scope.excluded.includes(d)}
                onChange={(e) => choose(withDetail(scope, d, e.target.checked))}
              />
              {detailNames[d]}
            </label>
          ))}
        </fieldset>
      )}
      <Outcome value={scope.required} change={(required) => choose({ ...scope, required })} />
      <Preview title={target.title} scope={scope} />
      <div className="row end wrap">
        <button className="secondary" onClick={close}>
          Annulla
        </button>
        <button
          className="primary"
          onClick={() => {
            const same =
              inherit === followsPart &&
              scope.depth === initial.depth &&
              scope.required === initial.required &&
              scope.excluded === initial.excluded
            if (!objective) saveScope(props, (current) => changeScope(current, contents, part, scope))
            else if (!same || originalScore !== score)
              saveScope(props, (current) =>
                changeTopic(current, contents, {
                  topic: objective,
                  scope: same ? undefined : scope,
                  inherit,
                  score: score === originalScore ? undefined : (score ?? null),
                }),
              )
            close()
          }}
        >
          Applica
        </button>
      </div>
    </Modal>
  )
}

export function Specific(props: Editor & { exercise: Exercise; skip: () => void }) {
  const { actions, exercise, contents, skip } = props
  const { course } = actions.book
  const topic = course.objectives.find((o) => o.id === exercise.objectiveId)
  const [mode, setMode] = useState<'specific' | 'error'>()
  const [detail, setDetail] = useState(() => suggestedDetail(exercise))
  const [concept, setConcept] = useState(false)
  const [note, setNote] = useState('')
  const existing = course.scopes?.objectives[exercise.objectiveId] ?? standardScope
  const [required, setRequired] = useState(existing.required)
  if (!topic) return null
  const iso = /\bISO\b/i.test(
    [
      exercise.question,
      exercise.focus,
      exercise.knowledge,
      topic.title,
      'options' in exercise && exercise.options.map((o) => o.text).join(' '),
      exercise.type === 'match' && exercise.pairs.map((p) => p.left + ' ' + p.right).join(' '),
    ].join(' '),
  )
  const scope = concept
    ? { depth: 'concept' as const, excluded: existing.excluded, required }
    : withDetail({ depth: existing.depth, excluded: existing.excluded, required }, detail, true)
  const close = () => setMode(undefined)
  return (
    <div className={'row wrap ' + styles.actions}>
      <button className="link" onClick={() => setMode('specific')}>
        Troppo specifica
      </button>
      <button className="link" onClick={() => setMode('error')}>
        <Flag size={14} /> Segnala errore
      </button>
      {mode === 'specific' && (
        <Modal title="Troppo specifica" close={close}>
          <strong>{topic.title}</strong>
          <div className={styles.options}>
            <button className="secondary" aria-pressed={!concept} onClick={() => setConcept(false)}>
              {detail === 'codes' && iso
                ? 'Non chiedermi i codici ISO per questo argomento'
                : 'Non chiedermi ' + detailNames[detail].toLowerCase() + ' per questo argomento'}
            </button>
            {!concept && (
              <select
                aria-label="Dettaglio da escludere"
                value={detail}
                onChange={(e) => setDetail(e.target.value as Detail)}
              >
                {detailKeys.map((d) => (
                  <option key={d} value={d}>
                    {detailNames[d]}
                  </option>
                ))}
              </select>
            )}
            <button className="secondary" aria-pressed={concept} onClick={() => setConcept(true)}>
              Solo concetti per questo argomento
            </button>
            <button
              className="link"
              onClick={() => {
                close()
                skip()
              }}
            >
              Salta solo questa domanda
            </button>
          </div>
          <Outcome value={required} change={setRequired} />
          <Preview title={iso ? 'ISO' : topic.title} scope={scope} />
          <p className="small">La domanda sarà messa da parte. Le risposte restano nello storico.</p>
          <div className="row end wrap">
            <button className="secondary" onClick={close}>
              Annulla
            </button>
            <button
              className="primary"
              onClick={() => {
                saveScope(props, (current) => changeScope(current, contents, topic, scope, exercise.id))
                close()
              }}
            >
              Applica
            </button>
          </div>
        </Modal>
      )}
      {mode === 'error' && (
        <Modal title="Segnala errore" close={close}>
          <p>La domanda sarà messa da parte. La segnalazione resta nel corso e non viene inviata all’IA.</p>
          <label>
            Che cosa non torna?
            <textarea maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            className="primary"
            disabled={!note.trim()}
            onClick={() => {
              saveScope(props, (current) => reportError(current, exercise, note))
              close()
            }}
          >
            Salva segnalazione
          </button>
        </Modal>
      )}
    </div>
  )
}
