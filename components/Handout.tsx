'use client'
import { choiceItems, stageLabels } from '../lib/choices'
import type { Handout, HandoutPart } from '../lib/handout'
import { referenceReason } from '../lib/justification'
import { isReasoned, shuffled } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import { AnswerKey, Correction, optionLetter, typeNames } from './Exercise'
import { LessonView, Rich } from './Lesson'
import styles from './Handout.module.css'

type Options = Extract<Exercise, { type: 'choice' }>['options']

function OptionList({ options }: { options: Options }) {
  return (
    <>
      {options.filter((o) => o.correct).length > 1 && <small>Più risposte corrette.</small>}
      <ol className={styles.options}>
        {options.map((o, i) => (
          <li key={i}>
            <span className={styles.letter}>{optionLetter(i)}</span>
            <span>{o.text}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

/** An exercise as it is before answering. Nothing here gives the solution away. */
function Question({ exercise: e }: { exercise: Exercise }) {
  const items = e.type === 'choice' ? choiceItems(e) : []
  return (
    <div lang={e.lang ?? 'it'} className={styles.question}>
      {e.context && <div className={styles.context}>{e.context}</div>}
      {items.length > 1 ? (
        items.map((item, i) => (
          <div key={i} className={styles.item}>
            <small lang="it">
              {i + 1} · {stageLabels[item.stage]}
            </small>
            <strong>
              <Rich text={item.question} />
            </strong>
            <OptionList options={item.options} />
          </div>
        ))
      ) : (
        <div className={styles.item}>
          <strong>
            <Rich text={e.question} />
          </strong>
          {'options' in e && <OptionList options={e.options} />}
        </div>
      )}
      {e.type === 'cloze' && <p className={styles.cloze}>{e.text.replace(/_{3,}/g, '_'.repeat(18))}</p>}
      {e.type === 'match' && (
        <div className={styles.pairs}>
          <ol>
            {e.pairs.map((p) => (
              <li key={p.left}>{p.left}</li>
            ))}
          </ol>
          <ol type="A">
            {shuffled(
              e.pairs.map((p) => p.right),
              e.id,
            ).map((right) => (
              <li key={right}>{right}</li>
            ))}
          </ol>
        </div>
      )}
      {e.type === 'order' && (
        <ul className={styles.steps}>
          {shuffled(e.steps, e.id).map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      )}
      {e.type === 'truefalse' && <p>{e.lang === 'en' ? 'True / False' : 'Vero / Falso'}</p>}
      {isReasoned(e) && <div className={e.type === 'choiceJustify' ? styles.line : styles.lines} />}
    </div>
  )
}

function Solution({ exercise: e }: { exercise: Exercise }) {
  const lang = e.lang ?? 'it'
  const items = e.type === 'choice' ? choiceItems(e) : []
  return (
    <div className={styles.solution} lang={lang}>
      {items.length > 1 ? (
        items.map((item, i) => (
          <div key={i} className={styles.numbered}>
            <strong>{i + 1}</strong>
            <Correction options={item.options} lang={lang} />
          </div>
        ))
      ) : 'options' in e ? (
        <Correction options={e.options} lang={lang} />
      ) : (
        e.type === 'truefalse' && (
          <Correction
            truth={lang === 'en' ? (e.answer ? 'True' : 'False') : e.answer ? 'Vero' : 'Falso'}
            lang={lang}
          />
        )
      )}
      <AnswerKey exercise={e} />
      {isReasoned(e) &&
        (e.type === 'choiceJustify' ? (
          <p>{referenceReason(e, lang)}</p>
        ) : (
          <>
            <Rich text={e.model} />
            <ul>
              {e.criteria.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </>
        ))}
      <p>{e.explanation}</p>
    </div>
  )
}

const label = (e: Exercise, index: number) => 'Esercizio ' + (index + 1) + ' · ' + typeNames[e.type]
const solutions = (p: HandoutPart) => 'soluzioni-' + p.part.id

function Contents({ title, parts, solved }: { title: string; parts: HandoutPart[]; solved: boolean }) {
  return (
    // A long index fills its own page. A short one leaves room for the first lesson.
    <div role="navigation" aria-label="Indice" className={styles.contents} data-long={parts.length > 4}>
      {parts.map(({ part, lecture }, i) => (
        <div key={part.id}>
          {lecture !== title && lecture !== parts[i - 1]?.lecture && <strong>{lecture}</strong>}
          <a href={'#' + part.id}>{part.title}</a>
        </div>
      ))}
      {solved && (
        <a href="#soluzioni">
          <strong>Soluzioni</strong>
        </a>
      )}
    </div>
  )
}

export function HandoutView({ book, course, title, parts, pages }: Handout) {
  const solved = parts.filter((p) => p.exercises.length)
  return (
    <main className={styles.handout} lang="it">
      <small>Folio{title !== course && ' · ' + course}</small>
      {/* One lesson already opens with its own title. */}
      {parts.length > 1 && (
        <>
          <h1>{title}</h1>
          <Contents title={title} parts={parts} solved={solved.length > 0} />
        </>
      )}
      {parts.map((p) => (
        <article key={p.part.id} id={p.part.id}>
          <small>
            {[...new Set([p.lecture, p.module])].filter((name) => name !== p.part.title).join(' · ')}
          </small>
          <h1>{p.part.title}</h1>
          <LessonView
            id={'l-' + p.part.id}
            lesson={p.lesson}
            part={p.part}
            optionalBlocks={new Set(p.optional)}
            printed={{ book, pages }}
          />
          {p.exercises.length > 0 && (
            <section className={styles.exercises}>
              <h2>Esercizi</h2>
              <a href={'#' + solutions(p)}>Vai alle soluzioni</a>
              {p.exercises.map((e, i) => (
                <section key={e.id}>
                  <h3>{label(e, i)}</h3>
                  <Question exercise={e} />
                </section>
              ))}
            </section>
          )}
        </article>
      ))}
      {solved.length > 0 && (
        <article id="soluzioni">
          <h1>Soluzioni</h1>
          {solved.map((p) => (
            <section key={p.part.id} id={solutions(p)} className={styles.exercises}>
              <h2>{p.part.title}</h2>
              <a href={'#' + p.part.id}>Torna alla lezione</a>
              {p.exercises.map((e, i) => (
                <section key={e.id}>
                  <h3>{label(e, i)}</h3>
                  <Solution exercise={e} />
                </section>
              ))}
            </section>
          ))}
        </article>
      )}
    </main>
  )
}
