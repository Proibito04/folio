import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { localDay, shift } from '../lib/dates'
import { statusFor } from '../lib/planner'
import type { Contents, StudyPath } from '../lib/path'
import type { Attempt, Notebook, Workspace } from '../lib/types'

const baseURL = 'http://127.0.0.1:3182'
test.use({ baseURL })

async function state(page: Page) {
  const { workspace, rev }: { workspace: Workspace; rev: number } = await (
    await page.request.get('/api/state')
  ).json()
  const book = workspace.books.find((b) => b.id === workspace.current)!
  return { workspace, rev, book }
}
async function post(page: Page, endpoint: string, data: unknown) {
  const response = await page.request.post('/api/' + endpoint, { headers: { origin: baseURL }, data })
  expect(response.ok(), await response.text()).toBe(true)
}
async function prepare(page: Page, prefix: string) {
  // Seed the same synthetic source in an isolated SQLite workspace. Exercise the
  // normal consent, approval, generation and persisted study flow in Chromium.
  const { workspace, rev } = await state(page)
  const id = randomUUID()
  const book: Notebook = {
    id,
    course: {
      name: prefix + ' ' + id,
      examDate: shift(localDay(), 30),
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
            'Least privilege limits permission to the minimum needed. ISO 27001 defines ISMS requirements.',
            'Defense in depth relies on independent controls.',
          ].map((text, index) => ({ number: index + 1, text })),
        },
      ],
    },
  }
  await post(page, 'state', { rev, workspace: { current: id, books: [...workspace.books, book] } })
  await page.goto('/#percorso')
  await page.getByRole('button', { name: 'Autorizza', exact: true }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Genera il modulo', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Studia Limitare i privilegi', exact: true })).toBeVisible()
  const data: { path: StudyPath; contents: Contents } = await (
    await page.request.get('/api/path?book=' + id)
  ).json()
  return data
}

test('a narrow exclusion in a live lesson preserves the selection and deadline across reload and undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { path, contents } = await prepare(page, 'Scope')
  const [a, b] = path.modules[0].parts
  const code = contents[a.id].exercises.find((e) => e.purpose === 'inline')!
  await page.getByRole('button', { name: 'Studia Limitare i privilegi', exact: true }).click()
  const option = page.getByRole('button', { name: /ISO 27001/ })
  await option.click()
  await expect
    .poll(async () => (await state(page)).book.place?.inputs?.[code.id]?.response?.selected?.length)
    .toBe(1)
  const before = (await state(page)).book.place!
  await page.getByRole('button', { name: 'Troppo specifica' }).click()
  const dialog = page.getByRole('dialog', { name: 'Troppo specifica' })
  await expect(dialog).toContainText('Least privilege')
  await expect(dialog.getByRole('button', { name: /Non chiedermi i codici ISO/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await dialog.getByRole('button', { name: 'Applica' }).press('Enter')
  await expect(option).toHaveCount(0)
  await expect
    .poll(async () => (await state(page)).book.course.scopes?.objectives[a.objectives[0].id].retired)
    .toContain(code.id)
  await page.reload()
  const after = (await state(page)).book
  expect(after.place!.deadline).toBe(before.deadline)
  expect(after.place!.plan!.some((s) => s.exerciseId === code.id)).toBe(false)
  expect(after.course.scopes!.objectives[b.objectives[0].id]).toBeUndefined()
  expect(after.course.attempts).toHaveLength(0)
  await page.getByRole('button', { name: 'Annulla', exact: true }).click()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => (await state(page)).book.place?.plan).toEqual(before.plan)
  await page.reload()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Correggi', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.course.attempts.length).toBe(1)
  await page.getByRole('button', { name: 'Troppo specifica' }).click()
  await dialog.getByRole('button', { name: 'Solo concetti per questo argomento' }).click()
  await dialog.getByRole('button', { name: 'Applica' }).click()
  await expect
    .poll(async () => (await state(page)).book.place?.plan?.some((s) => s.phase === 'pending'))
    .toBe(true)
  const narrowed = (await state(page)).book
  expect(narrowed.course.attempts[0].result).toBe('correct')
  expect(statusFor(narrowed.course, a.objectives[0].id, localDay()).attempted).toBe(false)
  const recap = contents[a.id].exercises.find((e) => e.purpose === 'recap')!
  const refused = await page.request.post('/api/path', {
    headers: { origin: baseURL },
    data: {
      action: 'grade',
      lang: 'it',
      book: narrowed.id,
      exercise: recap.id,
      answer: 'Sola lettura oggi.',
    },
  })
  expect(refused.ok()).toBe(false)
  await page.reload()
  await expect(page.getByText('Approfondisci · facoltativo', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('button', { name: 'Annulla', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.place?.plan).toEqual(before.plan)
  expect((await state(page)).book.course.attempts).toHaveLength(1)
})

test('offline quick failure stays due, clean success advances three days, timed review preserves its queue and skips do not count', async ({
  page,
}) => {
  const { path, contents } = await prepare(page, 'Review')
  const [a, b] = path.modules[0].parts
  const { workspace, rev, book } = await state(page)
  const today = localDay()
  book.course.attempts = [a, b].map((p): Attempt => {
    const e = contents[p.id].exercises.find((e) => e.purpose === 'inline')!
    return {
      id: randomUUID(),
      exerciseId: e.id,
      sessionId: 'prior',
      origin: 'inline',
      firstSubmission: true,
      objectiveId: e.objectiveId,
      day: shift(today, -1),
      skill: 'explain',
      result: 'correct',
      assisted: false,
      question: e.question,
      answer: 'Original',
      feedback: e.explanation,
      seconds: 30,
    }
  })
  await post(page, 'state', { rev, workspace })
  await post(page, 'path', { book: book.id, action: 'consent', value: false })
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/path'))
      sent.push(request.postDataJSON().action)
  })
  await page.goto('/')
  const panel = page.getByRole('region', { name: 'Ripasso' })
  const start = (title: string) =>
    panel.getByRole('group', { name: title, exact: true }).getByRole('button', { name: 'Già ripassato?' })
  const submit = page.getByRole('button', { name: 'Correggi', exact: true })
  const finish = page.getByRole('button', { name: 'Termina', exact: true })
  await expect(panel).toContainText('2 argomenti in scadenza')
  await start(a.objectives[0].title).click()
  await page.getByRole('button', { name: /Lettura senza scadenza/ }).click()
  await submit.click()
  await expect.poll(async () => (await state(page)).book.course.attempts.at(-1)?.result).toBe('incorrect')
  await expect(page.getByRole('button', { name: 'Riprova' })).toHaveCount(0)
  await finish.click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.goto('/')
  await page.reload()
  await expect(panel).toContainText('Verifica già usata oggi')
  await expect(start(a.objectives[0].title)).toHaveCount(0)
  const failed = (await state(page)).book
  expect(statusFor(failed.course, a.objectives[0].id, today).due).toBe(today)
  await start(b.objectives[0].title).click()
  await page.getByRole('button', { name: /Controlli indipendenti sul contratto/ }).click()
  await submit.click()
  await expect.poll(async () => (await state(page)).book.course.attempts.length).toBe(4)
  await finish.click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.goto('/')
  await expect(panel).toContainText('1 argomento in scadenza')
  const passed = (await state(page)).book
  expect(statusFor(passed.course, b.objectives[0].id, today).due).toBe(shift(today, 3))
  expect(passed.course.attempts.slice(-2).map((a) => [a.origin, a.firstSubmission, a.result])).toEqual([
    ['quick', true, 'incorrect'],
    ['quick', true, 'correct'],
  ])
  await panel.getByRole('button', { name: '10 minuti', exact: true }).click()
  await panel.getByRole('button', { name: 'Ripassa · 10 min' }).click()
  await expect(page.getByRole('button', { name: 'Interrompi il ripasso' })).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place?.minutes).toBe(10)
  const queue = (await state(page)).book.place!
  expect(queue.plan!.every((s) => s.reason && s.phase === 'review')).toBe(true)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Interrompi il ripasso' })).toBeVisible()
  expect((await state(page)).book.place!.plan).toEqual(queue.plan)
  for (const _step of queue.plan!) await page.getByRole('button', { name: /^Salta( e termina)?$/ }).click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await expect(page.getByRole('heading', { name: 'Ripasso completato' })).toHaveCount(0)
  expect((await state(page)).book.course.attempts).toHaveLength(4)
  expect(sent).toEqual([])
})
