import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Lightbulb, RotateCcw, X } from 'lucide-react'
import { message, request } from '../lib/client'
import { answerText, autoGrade, isReasoned, shuffled, verdict, type Lang } from '../lib/path'
import type { Exercise, GradeOutput } from '../lib/path-schema'
import type { Attempt, Response } from '../lib/types'
import { Rich } from './Lesson'
import styles from './Path.module.css'

export type Answered = Pick<
  Attempt,
  | 'result'
  | 'answer'
  | 'feedback'
  | 'assisted'
  | 'seconds'
  | 'ai'
  | 'confidence'
  | 'gap'
  | 'review'
  | 'response'
>

const typeNames: Record<Exercise['type'], string> = {
  choice: 'Scelta multipla',
  cloze: 'Completamento',
  match: 'Abbinamento',
  order: 'Riordino',
  truefalse: 'Vero o falso, con motivazione',
  open: 'Risposta aperta',
  error: 'Trova l’errore',
  case: 'Caso pratico',
}
const levels = ['', 'Base', 'Intermedio', 'Avanzato']
export const verdicts: Record<Attempt['result'], string> = {
  correct: 'Corretta',
  partial: 'Parzialmente corretta',
  incorrect: 'Non corretta',
  ungraded: 'Non valutata',
}
const clarity = {
  clear: 'Chiaro ed efficace',
  understandable: 'Si capisce, ma si può migliorare',
  unclear: 'In alcuni punti non si capisce',
}

export function ExerciseCard({
  exercise: e,
  book,
  attempt,
  online,
  lang,
  setLang,
  draft,
  setDraft,
  consulted,
  answered,
}: {
  exercise: Exercise
  book: string
  /** The latest answer given in this session, if any. */
  attempt?: Attempt
  online: boolean
  lang: Lang
  setLang: (lang: Lang) => void
  draft: string
  setDraft: (draft: string) => void
  /** The student opened the source while answering. */
  consulted: boolean
  answered: (answer: Answered) => void
}) {
  const [response, setResponse] = useState<Response>(() => initial(e))
  const [confidence, setConfidence] = useState<Attempt['confidence']>()
  const [hint, setHint] = useState(false)
  const [retry, setRetry] = useState(false)
  const [solution, setSolution] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(Date.now())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const reasoned = isReasoned(e)
  const english = reasoned && lang === 'en'
  const showing = attempt && !retry
  const multiple = e.type === 'choice' && e.options.filter((o) => o.correct).length > 1
  const ready = reasoned
    ? !!draft.trim() && (e.type !== 'truefalse' || response.truth !== undefined)
    : e.type === 'choice'
      ? !!response.selected?.length
      : e.type === 'order' || !!response.texts?.every((t) => t.trim())
  const shared = () => ({
    answer: answerText(e, response, draft),
    response,
    confidence,
    assisted: hint || retry || consulted,
    // Leaving the page open is not study time.
    seconds: Math.min(1200, Math.round((Date.now() - started.current) / 1000)),
  })
  function finish(value: Answered) {
    answered(value)
    if (!alive.current) return
    setRetry(false)
    setSolution(false)
    setError('')
  }

  async function submit() {
    if (!ready || busy) return
    if (!isReasoned(e)) {
      const { result } = autoGrade(e, response)
      finish({
        ...shared(),
        result,
        feedback: e.explanation,
        gap: result === 'correct' ? undefined : e.focus,
      })
      return
    }
    // The answer is fixed when it is sent, even if grading takes a while.
    const sent = shared()
    setBusy(true)
    setError('')
    try {
      const grade: GradeOutput = await request('path', {
        action: 'grade',
        book,
        exercise: e.id,
        answer: draft,
        lang,
        truth: response.truth,
      })
      const result = verdict(e, grade, response.truth)
      finish({
        ...sent,
        ai: true,
        result,
        feedback: grade.feedback,
        gap: result === 'correct' || result === 'ungraded' ? undefined : grade.gap || e.focus,
        review: {
          lang,
          criteria: e.criteria.map((text, i) => {
            const found = grade.criteria.find((c) => c.id === 'C' + (i + 1))
            return { text, met: found?.met ?? 'no', note: found?.note ?? '' }
          }),
          english: grade.english,
        },
      })
    } catch (problem) {
      if (alive.current) setError(message(problem))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  function again() {
    started.current = Date.now()
    setResponse(initial(e))
    // Improving a written answer is more useful than starting it over.
    if (attempt && reasoned) setDraft(attempt.answer.replace(/^(Vero|Falso)\. /, ''))
    setConfidence(undefined)
    setRetry(true)
  }

  const question = english ? e.questionEn : e.question
  const context = english ? e.contextEn || e.context : e.context
  const given = showing ? (attempt.response ?? {}) : response
  const marks = showing && !reasoned ? autoGrade(e, given).right : []
  const revealed = !!showing && (solution || attempt.result === 'correct')
  const locked = !!showing || busy

  return (
    <section className={e.quick ? styles.quick : styles.exercise}>
      <div className="spread wrap">
        <span className="eyebrow">{e.quick ? 'Domanda lampo' : typeNames[e.type]}</span>
        {!e.quick && <span className="tag practice">{levels[e.difficulty]}</span>}
      </div>
      {reasoned && !showing && (
        <div className={styles.lang} role="group" aria-label="Lingua della risposta">
          <span>Rispondi in</span>
          {(['it', 'en'] as const).map((l) => (
            <button key={l} aria-pressed={lang === l} disabled={busy} onClick={() => setLang(l)}>
              {l === 'it' ? 'Italiano' : 'English'}
            </button>
          ))}
        </div>
      )}
      {context && (
        <div className={styles.context} lang={english ? 'en' : 'it'}>
          {context}
        </div>
      )}
      <h3 className="question" lang={english ? 'en' : 'it'}>
        <Rich text={question} />
      </h3>
      {multiple && !showing && <p className="small">Puoi scegliere più risposte.</p>}

      {e.type === 'choice' && (
        <div className={styles.options}>
          {e.options.map((o, i) => {
            const chosen = !!given.selected?.includes(i)
            const mark = showing && (chosen || revealed) ? (o.correct ? 'right' : chosen ? 'wrong' : '') : ''
            return (
              <div key={i}>
                <button
                  className={styles.option}
                  data-mark={mark || undefined}
                  aria-pressed={chosen}
                  disabled={locked}
                  onClick={() =>
                    setResponse({
                      selected: multiple
                        ? chosen
                          ? response.selected!.filter((n) => n !== i)
                          : [...(response.selected ?? []), i]
                        : [i],
                    })
                  }
                >
                  <span className={styles.letter}>
                    {mark === 'right' ? (
                      <Check size={16} />
                    ) : mark === 'wrong' ? (
                      <X size={16} />
                    ) : (
                      'ABCDEF'[i]
                    )}
                  </span>
                  <span>{o.text}</span>
                </button>
                {mark && <p className={styles.why}>{o.why}</p>}
              </div>
            )
          })}
        </div>
      )}
      {e.type === 'cloze' && (
        <p className={styles.cloze}>
          {e.text.split(/_{3,}/).map((piece, i) => (
            <span key={i}>
              {piece}
              {i < e.gaps.length && (
                <>
                  <input
                    aria-label={'Spazio ' + (i + 1)}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={locked}
                    data-mark={showing ? (marks[i] ? 'right' : 'wrong') : undefined}
                    size={Math.max(10, e.gaps[i].answer.length + 2)}
                    value={given.texts?.[i] ?? ''}
                    onChange={(ev) => setResponse({ texts: replace(response.texts, i, ev.target.value) })}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') void submit()
                    }}
                  />
                  {revealed && !marks[i] && <strong> {e.gaps[i].answer}</strong>}
                </>
              )}
            </span>
          ))}
        </p>
      )}
      {e.type === 'match' && (
        <div className={styles.pairs}>
          {e.pairs.map((pair, i) => (
            <label key={i}>
              <span>{pair.left}</span>
              <select
                disabled={locked}
                data-mark={showing ? (marks[i] ? 'right' : 'wrong') : undefined}
                value={given.texts?.[i] ?? ''}
                onChange={(ev) => setResponse({ texts: replace(response.texts, i, ev.target.value) })}
              >
                <option value="">Scegli…</option>
                {shuffled(
                  e.pairs.map((p) => p.right),
                  e.id,
                ).map((right) => (
                  <option key={right}>{right}</option>
                ))}
              </select>
              {revealed && !marks[i] && <small>Giusto: {pair.right}</small>}
            </label>
          ))}
        </div>
      )}
      {e.type === 'order' && (
        <ol className={styles.order}>
          {(given.texts ?? []).map((step, i, all) => (
            <li key={step} data-mark={showing ? (marks[i] ? 'right' : 'wrong') : undefined}>
              <span>{step}</span>
              {!locked && (
                <span className="row">
                  <button
                    className="icon"
                    aria-label={'Sposta su: ' + step}
                    disabled={!i}
                    onClick={() => setResponse({ texts: move(all, i, -1) })}
                  >
                    <ArrowUp size={17} />
                  </button>
                  <button
                    className="icon"
                    aria-label={'Sposta giù: ' + step}
                    disabled={i === all.length - 1}
                    onClick={() => setResponse({ texts: move(all, i, 1) })}
                  >
                    <ArrowDown size={17} />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {e.type === 'truefalse' && !showing && (
        <div className={styles.lang} role="group" aria-label="Vero o falso">
          {[true, false].map((value) => (
            <button
              key={String(value)}
              disabled={busy}
              aria-pressed={response.truth === value}
              onClick={() => setResponse({ truth: value })}
            >
              {english ? (value ? 'True' : 'False') : value ? 'Vero' : 'Falso'}
            </button>
          ))}
        </div>
      )}
      {reasoned && !showing && (
        <textarea
          aria-label="La tua risposta"
          rows={6}
          lang={lang}
          spellCheck
          disabled={busy}
          placeholder={
            english
              ? 'Write your answer in English, as you would in the exam…'
              : e.type === 'truefalse'
                ? 'Spiega perché…'
                : 'Scrivi la tua risposta…'
          }
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
        />
      )}

      {!showing && (
        <>
          {hint && (
            <div className="inset">
              <strong>Suggerimento · </strong>
              {e.hint}
            </div>
          )}
          {!e.quick && (
            <div className={styles.lang} role="group" aria-label="Quanto sei sicuro?">
              <span>Quanto sei sicuro?</span>
              {(['Poco', 'Abbastanza', 'Molto'] as const).map((label, i) => {
                const value = (i + 1) as 1 | 2 | 3
                return (
                  <button
                    key={label}
                    disabled={busy}
                    aria-pressed={confidence === value}
                    onClick={() => setConfidence(value)}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          )}
          {error && (
            <div role="alert" className="stack">
              {error}
              <button
                className="link"
                onClick={() =>
                  finish({
                    ...shared(),
                    result: 'ungraded',
                    feedback: 'Confronta la tua risposta con la soluzione.',
                  })
                }
              >
                Confronta da solo con la soluzione
              </button>
            </div>
          )}
          {reasoned && !online && (
            <p className="warning">
              ChatGPT non è collegato: collegalo dalle impostazioni per la correzione.
            </p>
          )}
          <div className="spread wrap">
            <button className="link" disabled={hint || busy} onClick={() => setHint(true)}>
              <Lightbulb size={17} />
              Suggerimento
            </button>
            <button className="primary" disabled={!ready || busy} onClick={() => void submit()}>
              {busy ? 'Correggo…' : 'Correggi'}
            </button>
          </div>
        </>
      )}

      {showing && (
        <>
          {reasoned && (
            <div className={styles.given} lang={attempt.review?.lang}>
              {attempt.answer}
            </div>
          )}
          <div className={styles.verdict} data-result={attempt.result} role="status">
            <strong>{verdicts[attempt.result]}</strong>
            {reasoned ? <p>{attempt.feedback}</p> : revealed && <p>{e.explanation}</p>}
            {!!attempt.review?.criteria.length && attempt.result !== 'ungraded' && (
              <ul className={styles.criteria}>
                {attempt.review.criteria.map((c, i) => (
                  <li key={i} data-met={c.met}>
                    <span
                      aria-label={c.met === 'yes' ? 'Presente' : c.met === 'partial' ? 'In parte' : 'Manca'}
                    >
                      {c.met === 'yes' ? <Check size={15} /> : c.met === 'partial' ? '½' : <X size={15} />}
                    </span>
                    {/* The criterion itself can give the answer away before a second try. */}
                    <span>{c.met === 'yes' || revealed ? c.text + (c.note ? ' ' : '') : ''}</span>
                    <small>
                      {c.note || (c.met === 'yes' || revealed ? '' : 'Manca un punto richiesto.')}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {attempt.review?.english && (
            <div className={styles.english}>
              <strong>Il tuo inglese · {clarity[attempt.review.english.clarity]}</strong>
              <small>Non influisce sul giudizio dei contenuti.</small>
              {attempt.review.english.corrections.map((c, i) => (
                <div key={i} className={styles.correction}>
                  <span lang="en">
                    <s>{c.original}</s> → <strong>{c.better}</strong>
                  </span>
                  <small>{c.why}</small>
                </div>
              ))}
              <details>
                <summary>La tua risposta in un inglese da esame</summary>
                <p lang="en">{attempt.review.english.improved}</p>
              </details>
            </div>
          )}
          {solution && reasoned && (
            <div className="inset stack">
              <strong>Una risposta completa</strong>
              <p lang={attempt.review?.lang ?? lang}>
                {(attempt.review?.lang ?? lang) === 'en' ? e.modelEn : e.model}
              </p>
              {e.type === 'truefalse' && <p>L’affermazione è {e.answer ? 'vera' : 'falsa'}.</p>}
              <small>{e.explanation}</small>
            </div>
          )}
          {solution && e.type === 'order' && (
            <ol className="inset">
              {e.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
          <div className="row wrap">
            {attempt.result !== 'correct' && (
              <button className="secondary" onClick={again}>
                <RotateCcw size={16} />
                {reasoned ? 'Migliora la risposta' : 'Riprova'}
              </button>
            )}
            {!solution && (reasoned || attempt.result !== 'correct') && (
              <button className="link" onClick={() => setSolution(true)}>
                Mostra la soluzione
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function initial(e: Exercise): Response {
  if (e.type === 'order') return { texts: shuffled(e.steps, e.id) }
  if (e.type === 'match') return { texts: e.pairs.map(() => '') }
  if (e.type === 'cloze') return { texts: e.gaps.map(() => '') }
  return {}
}
const replace = (list: string[] | undefined, index: number, value: string) =>
  (list ?? []).map((old, i) => (i === index ? value : old))
export function move<T>(list: T[], index: number, by: number) {
  const next = [...list]
  ;[next[index], next[index + by]] = [next[index + by], next[index]]
  return next
}
