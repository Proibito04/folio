import { useState } from 'react'
import { SendHorizontal } from 'lucide-react'
import { message, request } from '../lib/client'
import { reviewForAttempt } from '../lib/english'
import { isReasoned } from '../lib/path'
import { selectedText } from '../lib/choices'
import type { Exercise, FollowUp } from '../lib/path-schema'
import type { Attempt, Lesson } from '../lib/types'
import { Send } from './Common'
import styles from './Path.module.css'

type Target =
  | { book: string; exercise: Exercise; revealed: boolean; signal: AbortSignal }
  | { lesson: Lesson; pause: () => void }

export function Clarify({ attempt, ...target }: Target & { attempt: Attempt }) {
  const guided = 'exercise' in target
  const [turns, setTurns] = useState<FollowUp['history']>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const history = turns.slice(-4)
  const { answer: studentAnswer, result } = attempt
  const suggestions = guided
    ? ['Più semplice', 'Fammi un esempio']
    : ['Explain more simply', 'Give an example']

  function show(question: string, reply: string) {
    setTurns([...turns, { question, reply }])
    if (draft.trim() === question) setDraft('')
  }

  async function ask(question: string) {
    if (!question || pending) return
    setPending(question)
    if (!guided) return // Standalone study previews each request before sending.
    const { exercise, book, revealed } = target
    setError('')
    try {
      // The answer may still be saving when the student taps a suggestion.
      const input: FollowUp = {
        question,
        history,
        studentAnswer: studentAnswer.slice(0, 10000),
        result,
        feedback: isReasoned(exercise)
          ? attempt.feedback
          : exercise.type === 'choice'
            ? selectedText(exercise, attempt.response ?? {}, 'why').slice(0, 4000)
            : undefined,
        review: reviewForAttempt(attempt),
        revealed,
      }
      const { reply } = await request(
        'path',
        { action: 'clarify', book, exercise: exercise.id, input },
        target.signal,
      )
      show(question, reply)
    } catch (problem) {
      setError(message(problem))
    } finally {
      setPending('')
    }
  }

  return (
    <div
      className={styles.clarify}
      role="group"
      aria-label={guided ? 'Chiedi a ChatGPT sulla risposta' : 'Ask about this answer'}
    >
      <div role="log" aria-label={guided ? 'Chiarimenti' : 'Follow-up questions'}>
        {turns.map(({ question, reply }, i) => (
          <div className={styles.turn} key={i}>
            <strong>{question}</strong>
            <p className="prose">{reply}</p>
          </div>
        ))}
        {guided && pending && (
          <div className="row small" role="status">
            <span className={styles.spinner} aria-hidden />
            ChatGPT sta rispondendo…
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="row wrap">
        {suggestions.map((question) => (
          <button
            key={question}
            className="secondary"
            disabled={!!pending}
            onClick={() => void ask(question)}
          >
            {question}
          </button>
        ))}
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault()
            void ask(draft.trim())
          }}
        >
          <input
            aria-label={guided ? 'Domanda sulla spiegazione' : 'Question about the explanation'}
            placeholder={guided ? 'Chiedi a ChatGPT…' : 'Ask ChatGPT…'}
            maxLength={600}
            value={draft}
            disabled={!!pending}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            className="icon"
            aria-label={guided ? 'Invia domanda' : 'Ask question'}
            disabled={!!pending || !draft.trim()}
          >
            <SendHorizontal size={18} />
          </button>
        </form>
      </div>
      {!turns.length && (
        <small>{guided ? 'Puoi fare anche domande generali.' : 'You can also ask general questions.'}</small>
      )}
      {!guided && pending && (
        <Send<{ reply: string }>
          task="clarify"
          title="Ask about this answer"
          pause={target.pause}
          data={{
            question: pending,
            history,
            studentAnswer,
            result,
            feedback: attempt.feedback,
            exercise: {
              question: attempt.question,
              explanation: target.lesson.explanation,
              example: target.lesson.example,
            },
          }}
          close={() => setPending('')}
          apply={({ reply }) => show(pending, reply)}
        />
      )}
    </div>
  )
}
