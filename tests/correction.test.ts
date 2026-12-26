import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, pending, storeEnglish } from '../lib/correction'
import { applyEnglishCorrections, reviewForAttempt } from '../lib/english'
import type { Actions } from '../lib/client'
import type { Attempt, Notebook } from '../lib/types'

const edit = (original: string, better: string) => ({ original, better, why: 'Regola' })

test('English keeps small fixes even in long quotes and drops unchanged sentences and broad rewrites', () => {
  const agreement = edit(
    'The receiver choose this number, the SPI will be 411.',
    'The receiver chooses this number, and the SPI will be 411.',
  )
  const valid = 'The connection from East to West remains valid.'
  const article = edit('They will agree on new pair of keys.', 'They will agree on a new pair of keys.')
  const rewrite = edit(
    'For the new unidirectional tunnel the sequence counter will be 0, the anti-replay will be set at an empty state',
    'For the new unidirectional tunnel, the sequence counter will be 0, and the anti-replay state will be initialized as empty.',
  )
  const answer = [agreement.original, valid, article.original, rewrite.original].join('\n')
  const proposal = {
    clarity: 'clear' as const,
    corrections: [article, edit(valid, valid), agreement, rewrite],
    improved: 'A completely different answer.',
  }
  const result = applyEnglishCorrections(answer, proposal)
  assert.deepEqual(result, {
    clarity: 'clear',
    corrections: [agreement, article],
    improved: [agreement.better, valid, article.better, rewrite.original].join('\n'),
  })
  assert.deepEqual(applyEnglishCorrections(answer, result), result)
})

test('cosmetic changes, invented quotes and changes to values leave the answer intact', () => {
  const answer = 'It’s valid. The SPI is 411.'
  const corrections = [
    edit('It’s valid.', "It's   valid!"),
    edit('valid', 'va\u200blid'),
    edit('The SPI', 'the SPI'),
    edit('The SPI is 411.', 'The SPI is 412.'),
    edit('It remain valid', 'It remains valid'),
    edit('lid', 'lids'),
  ]
  assert.deepEqual(applyEnglishCorrections(answer, { clarity: 'clear', corrections }), {
    clarity: 'clear',
    corrections: [],
    improved: answer,
  })
})

test('a shorter word inside another word does not make the quote ambiguous', () => {
  const result = applyEnglishCorrections('The receiver choose. The sender chooses.', {
    clarity: 'clear',
    corrections: [edit('choose', 'chooses')],
  })
  assert.equal(result.improved, 'The receiver chooses. The sender chooses.')
})

test('apply each edit once and avoid ambiguous, overlapping or cascading replacements', () => {
  const article = edit('with new pair', 'with a new pair')
  const result = applyEnglishCorrections('They start with new pair and end with new keys.', {
    clarity: 'understandable',
    corrections: [
      edit('with new', 'with a new'),
      article,
      article,
      edit('new pair', 'a new pair'),
      edit('a new pair', 'the new pair'),
    ],
  })
  assert.deepEqual(result.corrections, [article])
  assert.equal(result.improved, 'They start with a new pair and end with new keys.')
})

test('filter old English feedback against the student text without modifying the saved attempt', () => {
  const correction = edit('must to give', 'must give')
  const attempt = {
    answer: 'Option A · You must to give access.',
    reasonText: 'You must to give access.',
    review: {
      lang: 'en',
      criteria: [],
      english: {
        clarity: 'clear',
        corrections: [edit('Option A', 'Option B'), correction, edit('access', 'access')],
        improved: 'Access must be granted.',
      },
    },
  } satisfies Pick<Attempt, 'review' | 'reasonText' | 'answer'>
  const saved = structuredClone(attempt)
  assert.deepEqual(reviewForAttempt(attempt)?.english, {
    clarity: 'clear',
    corrections: [correction],
    improved: 'You must give access.',
  })
  assert.deepEqual(attempt, saved)
})

test('one in-flight request per question even across remount and no stuck lock after failure', async () => {
  let release = () => {}
  const gate = {
    promise: new Promise<void>((resolve) => {
      release = resolve
    }),
  }
  const first = once('q', () => gate.promise)
  assert.ok(pending('q'))
  await once('q', async () => assert.fail('duplicate'))
  release()
  await first
  assert.equal(pending('q'), false)
  await assert.rejects(
    once('q', async () => {
      throw Error('offline')
    }),
  )
  assert.equal(pending('q'), false)
})

test('English updates only one matching attempt once and cannot overwrite a retry, grade or reset', () => {
  const attempt = (id: string) => ({ id, review: { lang: 'en', criteria: [] }, result: 'incorrect' })
  let book = { course: { attempts: [attempt('first'), attempt('second')] } } as unknown as Notebook
  const update: Actions['update'] = (patch) => {
    book = { ...book, ...(typeof patch === 'function' ? patch(book) : patch) }
  }
  const english = { clarity: 'clear' as const, improved: 'Text', corrections: [] }
  storeEnglish(update, 'first', english)
  storeEnglish(update, 'first', { ...english, improved: 'out of date' })
  assert.deepEqual(book.course.attempts, [
    { ...attempt('first'), review: { ...attempt('first').review, english } },
    attempt('second'),
  ])
  book.course.attempts = []
  storeEnglish(update, 'first', english)
  assert.deepEqual(book.course.attempts, [])
})
