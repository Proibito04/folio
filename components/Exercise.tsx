import { useId, useRef, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, Check, Lightbulb, RotateCcw, X } from 'lucide-react'
import { choiceItems, choiceSelections, reviewChoiceDisplay, stageLabels } from '../lib/choices'
import { referenceReason } from '../lib/justification'
import { correctEnglish, once, pending, storeEnglish, subscribe } from '../lib/correction'
import { message, request, type Actions } from '../lib/client'
import { answerText, autoGrade, isReasoned, shuffled, verdict, type Lang } from '../lib/path'
import type { Exercise, GradeOutput } from '../lib/path-schema'
import type { Attempt, ExerciseInput, Response } from '../lib/types'
import { Clarify } from './Clarify'
import { LanguageReview } from './English'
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
  | 'reasonText'
  | 'choiceDisplay'
  | 'beforeOptions'
  | 'id'
>

const typeNames: Record<Exercise['type'], string> = {
  choice: 'Scelta multipla',
  choiceJustify: 'Scelta con motivazione',
  cloze: 'Completamento',
  match: 'Abbinamento',
  order: 'Riordino',
  truefalse: 'Vero o falso, con motivazione',
  open: 'Risposta aperta',
  error: 'Trova l’errore',
  case: 'Caso pratico',
}
const levels = ['', 'Base', 'Intermedio', 'Avanzato']
const optionLetter = (index: number) => 'ABCDEF'[index]
export const verdicts: Record<Attempt['result'], string> = {
  correct: 'Corretta',
  partial: 'Parzialmente corretta',
  incorrect: 'Non corretta',
  ungraded: 'Non valutata',
}

export function ExerciseCard({
  exercise: e,
  actions,
  quickCheck,
  book,
  attempt,
  online,
  consent,
  lang,
  setLang,
  signal,
  elapsed,
  stepStarted,
  input = {},
  edit,
  consulted,
  answered,
}: {
  actions: Actions
  exercise: Exercise
  quickCheck?: boolean
  book: string
  /** The latest answer given in this session, if any. */
  attempt?: Attempt
  online: boolean
  consent: boolean
  lang: Lang
  setLang: (lang: Lang) => void
  signal: AbortSignal
  elapsed: () => number
  stepStarted: number
  input?: ExerciseInput
  edit: (change: ExerciseInput) => void
  /** The student opened the source while answering. */
  consulted: boolean
  answered: (answer: Answered) => void
}) {
  const { draft = '', response = initial(e), confidence, hint, retryStarted, solution } = input
  const panelId = useId()
  const focusChoices = useRef(false)
  const retry = retryStarted !== undefined
  const choiceDisplay =
    !attempt && !retry && !quickCheck ? reviewChoiceDisplay(actions.book.place!, e) : undefined
  const unavailable = !online || !consent
  const setResponse = (response: Response) => edit({ response })
  const key = book + ':' + actions.book.place!.id + ':' + e.id
  const busy = useSyncExternalStore(
    subscribe,
    () => pending(key),
    () => false,
  )
  const reasoned = isReasoned(e)
  const english = reasoned && lang === 'en'
  const showing = attempt && !retry
  const given = showing ? (attempt.response ?? {}) : response
  const items = e.type === 'choice' ? choiceItems(e) : []
  const grouped = items.length > 1
  const mixedTest = items.length === 10
  const selections = choiceSelections(given, items.length || 1)
  const waiting =
    choiceDisplay === 'recall-first' && input.beforeOptions === undefined && !selections.some((s) => s.length)
  const ready = reasoned
    ? !!draft.trim() &&
      (e.type !== 'choiceJustify' || response.selected?.length === 1) &&
      (e.type !== 'truefalse' || response.truth !== undefined)
    : e.type === 'choice'
      ? selections.every((s) => s.length > 0)
      : e.type === 'order' || !!response.texts?.every((t) => t.trim())
  const shared = () => ({
    answer: answerText(e, response, draft),
    reasonText: reasoned ? draft.trim() : undefined,
    response,
    confidence,
    choiceDisplay,
    beforeOptions: choiceDisplay === 'recall-first' ? input.beforeOptions : undefined,
    assisted: hint || retry || consulted,
    seconds: Math.max(0, elapsed() - (retryStarted ?? stepStarted)),
  })
  function submit() {
    if (!ready || busy || showing || waiting) return
    const id = crypto.randomUUID()
    const sent = { ...shared(), id }
    if (!isReasoned(e)) {
      const { result } = autoGrade(e, response)
      answered({ ...sent, result, feedback: e.explanation, gap: result === 'correct' ? undefined : e.focus })
      return
    }
    const saveWithoutGrade = (feedback: string, english?: NonNullable<Attempt['review']>['english']) =>
      answered({
        ...sent,
        result:
          e.type === 'choiceJustify' && !e.options[response.selected![0]].correct ? 'incorrect' : 'ungraded',
        feedback,
        review: { lang, criteria: [], english },
      })
    if (unavailable) {
      saveWithoutGrade(
        'Risposta salvata. Potrai richiedere la correzione quando ChatGPT sarà disponibile e autorizzato.',
      )
      return
    }
    const answer = draft.trim()
    void once(key, async () => {
      let recorded = false
      let early: NonNullable<Attempt['review']>['english']
      const subject = request(
        'path',
        {
          action: 'grade',
          attemptId: id,
          book,
          exercise: e.id,
          answer,
          lang,
          truth: response.truth,
          selected: response.selected?.[0],
        },
        signal,
      )
      if (lang === 'en')
        void correctEnglish(
          book,
          e.id,
          id,
          answer,
          (english) => {
            if (recorded) storeEnglish(actions.update, id, english)
            else early = english
          },
          signal,
        )
      try {
        const grade: GradeOutput & { attemptId: string } = await subject
        if (grade.attemptId !== id || signal.aborted) return
        const result = verdict(e, grade, response.truth, response.selected?.[0])
        answered({
          ...sent,
          ai: true,
          result,
          feedback: grade.feedback,
          gap: result === 'correct' || result === 'ungraded' ? undefined : grade.gap || e.focus,
          review: {
            lang,
            english: early,
            criteria: e.criteria.map((text, i) => {
              const found = grade.criteria.find((c) => c.id === 'C' + (i + 1))
              return { text, met: found?.met ?? 'no', note: found?.note ?? '' }
            }),
          },
        })
      } catch (problem) {
        if (!signal.aborted) saveWithoutGrade('Correzione non disponibile. ' + message(problem), early)
      } finally {
        recorded = true
      }
    })
  }
  function again() {
    if (grouped) focusChoices.current = true
    edit({
      retryStarted: elapsed(),
      // Improving a written answer is more useful than starting it over.
      response: e.type === 'choiceJustify' ? attempt?.response : undefined,
      draft:
        attempt && reasoned ? (attempt.reasonText ?? attempt.answer.replace(/^(Vero|Falso)\. /, '')) : '',
      solution: false,
    })
  }

  const question = (english && e.questionEn) || e.question
  const context = english ? e.contextEn || e.context : e.context
  const marks = showing && !reasoned ? autoGrade(e, given).right : []
  const revealed = !!showing && (solution || attempt.result === 'correct')
  const locked = !!showing || busy
  const questionLang = e.lang ?? (english ? 'en' : 'it')

  function optionsFor(options: Extract<Exercise, { type: 'choice' }>['options'], row = 0) {
    if (waiting) return null
    const multiple = options.filter((o) => o.correct).length > 1
    const selected = selections[row]
    function toggle(i: number) {
      const updated = !multiple
        ? [i]
        : selected.includes(i)
          ? selected.filter((n) => n !== i)
          : [...selected, i]
      const [first, ...moreSelected] = selections.map((s, n) => (n === row ? updated : s))
      setResponse(grouped ? { selected: first, moreSelected } : { selected: first })
    }
    return (
      <>
        {!showing && (multiple || mixedTest) && (
          <p className="small">{multiple ? 'Puoi scegliere più risposte.' : 'Scegli una risposta.'}</p>
        )}
        <div className={styles.options}>
          {options.map((o, i) => {
            const chosen = selected.includes(i)
            const mark = showing && chosen ? (o.correct ? 'right' : 'wrong') : undefined
            return (
              <div key={i}>
                <button
                  ref={(button) => {
                    if (button && row === 0 && i === 0 && focusChoices.current) {
                      focusChoices.current = false
                      button.focus()
                    }
                  }}
                  className={styles.option}
                  data-mark={mark}
                  aria-pressed={chosen}
                  disabled={locked}
                  onClick={() => toggle(i)}
                >
                  <span className={styles.letter}>
                    {mark === 'right' ? (
                      <Check size={16} />
                    ) : mark === 'wrong' ? (
                      <X size={16} />
                    ) : (
                      optionLetter(i)
                    )}
                  </span>
                  <span lang={questionLang}>{o.text}</span>
                </button>
                {mark && (
                  <p className={styles.why} lang={questionLang}>
                    {o.why}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </>
    )
  }

  return (
    <section className={e.quick ? styles.quick : styles.exercise}>
      <div className="spread wrap">
        <span className="eyebrow">
          {e.quick
            ? grouped
              ? 'Verifica nella lettura'
              : 'Domanda lampo'
            : mixedTest
              ? 'Test di 10 domande'
              : typeNames[e.type]}
        </span>
        {(!e.quick || grouped) && <span className="tag practice">{levels[e.difficulty]}</span>}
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
      {grouped && (
        <span className="small muted">
          {mixedTest
            ? '5 a risposta singola · 5 a risposta multipla'
            : items.length + ' quesiti · 1 esercizio'}
        </span>
      )}
      {context && (
        <div className={styles.context} lang={questionLang}>
          {context}
        </div>
      )}
      {grouped ? (
        items.map((item, i) => (
          <div
            key={i}
            className={styles.choiceItem}
            role="group"
            aria-label={`Quesito ${i + 1} di ${items.length}`}
          >
            <div className="spread wrap small">
              <strong>
                {i + 1} · {stageLabels[item.stage]}
              </strong>
              {showing && <span data-right={marks[i]}>{marks[i] ? 'Risposta corretta' : 'Da rivedere'}</span>}
            </div>
            <h3 className="question" lang={questionLang}>
              <Rich text={item.question} />
            </h3>
            {optionsFor(item.options, i)}
          </div>
        ))
      ) : (
        <>
          <h3 className="question" lang={questionLang}>
            <Rich text={question} />
          </h3>
          {'options' in e && optionsFor(e.options)}
        </>
      )}
      {waiting && (
        <div className="stack">
          <p>Prova a rispondere a mente prima di leggere le alternative.</p>
          <div>
            <button
              className="secondary"
              onClick={() => {
                focusChoices.current = true
                edit({ beforeOptions: Math.max(0, elapsed() - stepStarted) })
              }}
            >
              Mostra opzioni
            </button>
          </div>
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
          rows={e.type === 'choiceJustify' ? 2 : 6}
          maxLength={e.type === 'choiceJustify' ? 240 : 8000}
          lang={lang}
          spellCheck
          disabled={busy}
          placeholder={
            e.type === 'choiceJustify'
              ? english
                ? 'Give one reason in a short sentence.'
                : 'Motiva la scelta in una frase breve.'
              : english
                ? 'Write your answer in English, as you would in the exam…'
                : e.type === 'truefalse'
                  ? 'Spiega perché…'
                  : 'Scrivi la tua risposta…'
          }
          value={draft}
          onChange={(ev) => edit({ draft: ev.target.value })}
        />
      )}

      {!showing && !waiting && (
        <>
          {grouped && !ready && (
            <span className="small muted">
              Da completare · quesito {selections.findIndex((s) => !s.length) + 1}
            </span>
          )}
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
                    onClick={() => edit({ confidence: value })}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          )}
          {reasoned && unavailable && (
            <p className="warning">
              {online ? 'Autorizza ChatGPT nel percorso' : 'Collega ChatGPT dalle impostazioni'} per
              correggere la risposta scritta. Puoi salvarla anche senza correzione.
            </p>
          )}
          <div className="spread wrap">
            <button className="link" disabled={hint || busy} onClick={() => edit({ hint: true })}>
              <Lightbulb size={17} />
              Suggerimento
            </button>
            <button className="primary" disabled={!ready || busy} onClick={() => void submit()}>
              {busy ? 'Correggo…' : reasoned && unavailable ? 'Salva risposta' : 'Correggi'}
            </button>
          </div>
        </>
      )}

      {showing && (
        <>
          {reasoned && (
            <div className={styles.given} lang={attempt.review?.lang}>
              {attempt.reasonText && e.type === 'choiceJustify' ? attempt.reasonText : attempt.answer}
            </div>
          )}
          <div className={styles.verdict} data-result={attempt.result} role="status">
            <strong>{verdicts[attempt.result]}</strong>
            {grouped && (
              <>
                {' · '}
                <span>
                  {marks.filter(Boolean).length} su {items.length}
                </span>
              </>
            )}
            {reasoned ? (
              <p>{attempt.feedback}</p>
            ) : (
              (quickCheck || attempt.result === 'correct') && <p>{e.explanation}</p>
            )}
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
                    <span>{c.met === 'yes' ? c.text + (c.note ? ' ' : '') : ''}</span>
                    <small>{c.note || (c.met === 'yes' ? '' : 'Manca un punto richiesto.')}</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {online && consent && (
            <Clarify
              key={attempt.id}
              book={book}
              exercise={e}
              attempt={attempt}
              revealed={revealed}
              signal={signal}
            />
          )}
          <LanguageReview attempt={attempt} actions={actions} signal={signal} allowed={consent && online} />
          <div className="row wrap">
            {!quickCheck && attempt.result !== 'correct' && (
              <button className="secondary" onClick={again}>
                <RotateCcw size={16} />
                {reasoned
                  ? attempt.result === 'ungraded'
                    ? 'Riprova la correzione'
                    : 'Migliora la risposta'
                  : 'Riprova'}
              </button>
            )}
            {(reasoned || attempt.result !== 'correct') && (
              <button
                className="link"
                aria-controls={panelId}
                aria-expanded={!!solution}
                onClick={() => edit({ solution: !solution })}
              >
                {solution ? 'Nascondi la soluzione' : 'Mostra la soluzione'}
              </button>
            )}
          </div>
          {solution && (
            <section className="inset stack" id={panelId} aria-label="Soluzione" tabIndex={0}>
              {reasoned && (
                <>
                  <strong>
                    {e.type === 'choiceJustify'
                      ? 'Risposta corretta · ' + optionLetter(e.options.findIndex((o) => o.correct))
                      : 'Una risposta completa'}
                  </strong>
                  <p lang={e.lang ?? attempt.review?.lang ?? lang}>
                    {e.type === 'choiceJustify'
                      ? referenceReason(e, attempt.review?.lang ?? lang)
                      : ((attempt.review?.lang ?? lang) === 'en' && e.modelEn) || e.model}
                  </p>
                  {e.type === 'truefalse' && <p>L’affermazione è {e.answer ? 'vera' : 'falsa'}.</p>}
                  {e.type !== 'choiceJustify' && (
                    <ul>
                      {e.criteria.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {e.type === 'choice' &&
                (grouped ? items : [e]).map(({ options }, row) => {
                  const missing = options.filter((o, i) => o.correct && !selections[row].includes(i))
                  if (!missing.length) return null
                  return (
                    <div key={row}>
                      {grouped && <small>Quesito {row + 1}</small>}
                      {missing.map((o) => (
                        <div key={o.text} lang={questionLang}>
                          <strong>{o.text}</strong>
                          <p>{o.why}</p>
                        </div>
                      ))}
                    </div>
                  )
                })}
              {e.type === 'order' && (
                <ol>
                  {e.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              )}
              {e.type === 'match' &&
                e.pairs.map((p) => (
                  <p key={p.left}>
                    {p.left} → <strong>{p.right}</strong>
                  </p>
                ))}
              {e.type === 'cloze' && (
                <p>
                  {e.text.split(/_{3,}/).map((text, i) => (
                    <span key={i}>
                      {text}
                      <strong>{e.gaps[i]?.answer}</strong>
                    </span>
                  ))}
                </p>
              )}
              {!quickCheck && e.type !== 'choiceJustify' && <p>{e.explanation}</p>}
            </section>
          )}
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
