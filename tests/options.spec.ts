import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { reviewChoiceDisplay } from '../lib/choices'
import { completeGroup } from './grouped-choices'
import { localDay, shift } from '../lib/dates'
import { approve, type Contents, type StudyPath } from '../lib/path'
import { reviewPlace } from '../lib/review'
import type { Notebook, Workspace } from '../lib/types'

const baseURL = 'http://127.0.0.1:3185'
test.use({ baseURL })

async function state(page: Page) {
  const { workspace, rev }: { workspace: Workspace; rev: number } = await (
    await page.request.get('/api/state')
  ).json()
  const current = workspace.books.find((book) => book.id === workspace.current)!
  return { workspace, rev, current }
}
async function post(page: Page, endpoint: string, data: unknown) {
  const response = await page.request.post('/api/' + endpoint, { headers: { origin: baseURL }, data })
  expect(response.ok(), await response.text()).toBe(true)
}

async function start(page: Page, display: 'recall-first' | 'immediate') {
  const { workspace, rev } = await state(page)
  const id = randomUUID()
  const today = localDay()
  const book: Notebook = {
    id,
    course: {
      name: 'Options ' + id,
      examDate: shift(today, 30),
      minutes: 50,
      format: 'Written',
      attempts: [],
      objectives: [],
      sources: [
        {
          id: randomUUID(),
          name: 'Slides',
          kind: 'notes',
          fingerprint: id,
          questions: [],
          pages: [
            'Course outline',
            'Least privilege limits permission to the minimum needed.',
            'Defense in depth relies on independent controls.',
          ].map((text, index) => ({ number: index + 1, text })),
        },
      ],
    },
  }
  workspace.books.push(book)
  workspace.current = id
  await post(page, 'state', { rev, workspace })
  const loadPath = async (): Promise<{ path: StudyPath; contents: Contents; ready: string[] }> =>
    (await page.request.get('/api/path?book=' + id)).json()
  await post(page, 'path', { action: 'consent', value: true, book: id })
  await post(page, 'path', { action: 'skeleton', extend: false, book: id })
  await expect.poll(async () => (await loadPath()).path.modules.length).toBe(1)
  const { path } = await loadPath()
  book.course = approve(book.course, path)
  await post(page, 'state', { rev: (await state(page)).rev, workspace })
  await post(page, 'path', { action: 'generate', book: id, module: path.modules[0].id })
  await expect.poll(async () => (await loadPath()).ready.length).toBe(2)
  const { contents } = await loadPath()
  const items = contents[path.modules[0].parts[1].id].exercises
  const choice = items.find((e) => e.purpose === 'reserve')!
  if (choice.type !== 'choice') throw Error('Expected local choice')
  const recap = items.find((e) => e.purpose === 'recap')!
  book.course.attempts = [
    {
      id: randomUUID(),
      exerciseId: recap.id,
      sessionId: 'prior',
      origin: 'recap',
      firstSubmission: true,
      objectiveId: recap.objectiveId,
      day: shift(today, -1),
      skill: recap.skill,
      result: 'incorrect',
      assisted: false,
      question: recap.question,
      answer: 'One control',
      feedback: recap.explanation,
      seconds: 150,
    },
  ]
  const place = reviewPlace(book.course, contents, today, 10, {
    objectiveId: recap.objectiveId,
    skill: 'apply',
    early: true,
  })!
  expect(place.exercises).toEqual([choice.id, recap.id])
  // Choose which side of the pilot to exercise without changing the product’s sample rate.
  const key = Array.from({ length: 1000 }, (_, i) => 'review-' + i).find(
    (id) => reviewChoiceDisplay({ ...place, id }, choice) === display,
  )
  if (!key) throw Error('Expected pilot assignment')
  book.place = { ...place, id: key }
  await post(page, 'state', { rev: (await state(page)).rev, workspace })
  await post(page, 'path', { action: 'settings', book: id, answerLang: 'en' })
  if (display === 'recall-first') await post(page, 'path', { action: 'consent', value: false, book: id })
  else await page.route('**/api/account', (route) => route.fulfill({ json: { active: -1, accounts: [] } }))
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/path'))
      sent.push(request.postDataJSON().action)
  })
  await page.goto('/#percorso')
  await expect(page.getByText(choice.question, { exact: true })).toBeVisible()
  return { choice, sent }
}

test('a review draft stays editable past the estimate, across reload and an explicit exit', async ({
  page,
}) => {
  const minute = 60000
  const noon = new Date(localDay() + 'T12:00:00').getTime()
  await page.clock.install({ time: noon - minute })
  await page.clock.pauseAt(noon)
  await start(page, 'immediate')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const timer = page.getByRole('timer')
  const answer = page.getByLabel('La tua risposta')
  const draft = 'Independent layers'
  await button('Salta').click()
  await answer.fill(draft)
  await page.clock.fastForward(11 * minute)
  await expect(timer).toHaveText('11:00 attivi')
  await expect(answer).toBeEditable()
  await expect(answer).toHaveValue(draft)
  await expect.poll(async () => (await state(page)).current.place?.seconds).toBe(660)

  // An older version may have saved a wall-clock limit on this very step.
  const { workspace, current, rev } = await state(page)
  const place = current.place!
  expect(place.deadline).toBeUndefined()
  current.place = { ...place, startedAt: noon, deadline: noon + 10 * minute }
  await post(page, 'state', { workspace, rev })
  await page.reload()
  await expect(timer).toHaveText('11:00 attivi')
  await expect(answer).toHaveValue(draft)
  await button('Salva ed esci').click()
  await expect(button('Continua')).toBeEnabled()
  await page.clock.fastForward(30 * minute)
  await button('Continua').click()
  await expect(timer).toHaveText('11:00 attivi')
  await expect(answer).toHaveValue(draft)
  await page.clock.fastForward(2 * minute)
  await answer.fill(draft + ' reduce risk.')
  await button('Salva risposta').click()
  await button('Termina').click()
  await expect(page.getByText(/13:00 di studio/)).toBeVisible()
  await expect.poll(async () => (await state(page)).current.place).toBeUndefined()
  const book = (await state(page)).current
  expect(book.course.attempts.at(-1)).toMatchObject({ seconds: 780, reasonText: draft + ' reduce risk.' })
  expect(book.runs?.at(-1)).toMatchObject({
    id: place.id,
    status: 'finished',
    planned: 600,
    elapsed: 780,
    seconds: 780,
    timing: { [place.exercises[1]]: 780 },
  })
  expect(book.completions?.at(-1)).toMatchObject({ id: place.id, kind: 'review', seconds: 780 })
  expect(book.studied).toBe(780)
})

for (const display of ['recall-first', 'immediate'] as const)
  test('review choice with ' + display + ' persists and writing stays local', async ({ page }) => {
    const sampled = display === 'recall-first'
    await page.setViewportSize(sampled ? { width: 375, height: 812 } : { width: 1366, height: 768 })
    const { choice, sent } = await start(page, display)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const option = (text: string) => page.getByRole('button').filter({ hasText: text })
    const reveal = button('Mostra opzioni')
    const submit = button('Correggi')
    const first = option(choice.options[0].text)
    let beforeOptions: number | undefined
    if (sampled) {
      await expect(first).toHaveCount(0)
      await expect(submit).toHaveCount(0)
      await reveal.press('Enter')
      await expect(first).toBeFocused()
      await expect
        .poll(async () => (await state(page)).current.place?.inputs?.[choice.id]?.beforeOptions)
        .toBeGreaterThanOrEqual(0)
      beforeOptions = (await state(page)).current.place!.inputs![choice.id].beforeOptions
      await page.reload()
      await expect(first).toBeVisible()
      await button('Salta').click()
      await button('Indietro').click()
    }
    await expect(reveal).toHaveCount(0)
    await expect(first).toBeVisible()
    await expect(submit).toBeDisabled()
    expect((await state(page)).current.course.attempts).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    )
    await option(choice.options.find((o) => !o.correct)!.text).click()
    await completeGroup(page, 3, false)
    await submit.click()
    const attempts = async () => (await state(page)).current.course.attempts
    await expect.poll(async () => (await attempts()).length).toBe(2)
    const attempt = (await attempts())[1]
    expect(attempt).toMatchObject({
      choiceDisplay: display,
      result: 'incorrect',
      origin: 'review',
      firstSubmission: true,
      assisted: false,
    })
    expect(attempt.beforeOptions).toBe(beforeOptions)
    await button('Riprova').click()
    await expect(reveal).toHaveCount(0)
    await option(choice.options.find((o) => o.correct)!.text).click()
    await completeGroup(page, 3)
    await submit.click()
    await expect.poll(async () => (await attempts()).length).toBe(3)
    const retry = (await attempts())[2]
    expect(retry).toMatchObject({ result: 'correct', retryOf: attempt.id, assisted: true })
    expect(retry.choiceDisplay).toBeUndefined()
    await button('Avanti').click()
    await expect(
      page.getByText(sampled ? /Autorizza ChatGPT nel percorso/ : /Collega ChatGPT dalle impostazioni/),
    ).toBeVisible()
    const answer = 'Use independent layers.'
    await page.getByLabel('La tua risposta').fill(answer)
    await button('Salva risposta').click()
    await expect.poll(async () => (await attempts()).length).toBe(4)
    expect((await attempts())[3]).toMatchObject({
      result: 'ungraded',
      reasonText: answer,
      review: { lang: 'en' },
    })
    await page.reload()
    await expect(page.getByText('Non valutata', { exact: true })).toBeVisible()
    expect(sent).toEqual([])
  })
