import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, pending, storeEnglish } from '../lib/correction'
import type { Actions } from '../lib/client'
import type { Notebook } from '../lib/types'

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
