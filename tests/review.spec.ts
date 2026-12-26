import { randomUUID } from 'node:crypto'
import { completeGroup } from './grouped-choices'
import { expect, test, type Page } from '@playwright/test'
import { localDay, shift } from '../lib/dates'
import { statusFor } from '../lib/planner'
import { itemIdentity } from '../lib/session'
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

test('a narrow exclusion in a live lesson preserves the selection and start time across reload and undo', async ({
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
  expect(after.place!.startedAt).toBe(before.startedAt)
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

test('offline quick checks survive midnight, clean success advances three days and review skips do not count', async ({
  page,
}) => {
  const { path, contents } = await prepare(page, 'Review')
  const [a, b] = path.modules[0].parts
  const { workspace, rev, book } = await state(page)
  const today = localDay()
  book.course.attempts = [a, b].map((p): Attempt => {
    const e = contents[p.id].exercises.find((e) => e.purpose === 'inline' || e.type === 'match')!
    return {
      id: randomUUID(),
      exerciseId: e.id,
      sessionId: 'prior',
      origin: e.quick ? 'inline' : 'practice',
      firstSubmission: true,
      objectiveId: e.objectiveId,
      day: shift(today, -2),
      skill: e.skill,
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
  // Start just before midnight and submit on the server's actual local day.
  const midnight = new Date(today + 'T00:00:00').getTime()
  await page.clock.install({ time: midnight - 120000 })
  await page.clock.pauseAt(midnight - 60000)
  await page.goto('/')
  const panel = page.getByRole('region', { name: 'Ripasso' })
  const start = (title: string) =>
    panel.getByRole('group', { name: title, exact: true }).getByRole('button', { name: 'Già ripassato?' })
  const submit = page.getByRole('button', { name: 'Correggi', exact: true })
  const finish = page.getByRole('button', { name: 'Termina', exact: true })
  await expect(panel).toContainText('2 argomenti in scadenza')
  await start(a.objectives[0].title).click()
  const selection = page.getByRole('button', { name: /Lettura senza scadenza/ })
  await selection.click()
  const timer = page.getByRole('timer')
  await expect(timer).toHaveText('00:00 attivi')
  await page.clock.fastForward(120000)
  await expect(timer).toHaveText('02:00 attivi')
  await expect(selection).toHaveAttribute('aria-pressed', 'true')
  await submit.click()
  await expect
    .poll(async () => (await state(page)).book.course.attempts.at(-1))
    .toMatchObject({
      result: 'incorrect',
      seconds: 120,
      day: today,
    })
  await expect(page.getByRole('button', { name: 'Riprova' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ripassa questo punto' }).click()
  await expect(timer).toHaveText('00:00 attivi')
  await page.clock.fastForward(6 * 60000)
  await expect(timer).toHaveText('06:00 attivi')
  await expect.poll(async () => (await state(page)).book.place?.seconds).toBe(360)
  const followUp = (await state(page)).book.place!
  expect(followUp.deadline).toBeUndefined()
  for (const _ of followUp.plan!) await page.getByRole('button', { name: /^Salta( e termina)?$/ }).click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.goto('/')
  await page.reload()
  await expect(panel).toContainText('Verifica già usata oggi')
  await expect(start(a.objectives[0].title)).toHaveCount(0)
  const failed = (await state(page)).book
  expect(statusFor(failed.course, a.objectives[0].id, today).due).toBe(shift(today, -1))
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
  expect(queue.deadline).toBeUndefined()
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

test('a lesson card shows inherited depth once and lets the keyboard set and clear an exception', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { path } = await prepare(page, 'Review')
  const part = path.modules[0].parts[0]
  const topic = part.objectives[0]
  const card = page.getByRole('group', { name: part.title, exact: true })
  const preset = card.getByRole('button', { name: 'Profondità ' + part.title })
  const edit = card.getByRole('button', { name: 'Profondità ' + topic.title })
  const dialog = page.getByRole('dialog', { name: 'Profondità' })
  const level = dialog.getByLabel('Livello')
  const apply = dialog.getByRole('button', { name: 'Applica' })
  await expect(card.getByRole('button', { name: 'Studia ' + part.title })).toHaveText('Studia')
  await expect(preset).toContainText('Da esame')
  await expect(edit).toHaveText(topic.title)
  await edit.press('Enter')
  await expect(level).toHaveValue('inherit')
  await level.selectOption('advanced')
  await apply.press('Enter')
  await expect(edit).toBeFocused()
  await expect(edit).toContainText('Approfondito')
  await preset.press('Space')
  await level.selectOption('concept')
  await apply.press('Enter')
  await expect(preset).toContainText('Solo concetti')
  await expect(edit).toContainText('Approfondito')
  await edit.press('Enter')
  await level.selectOption('inherit')
  await apply.press('Enter')
  await expect(edit).toHaveText(topic.title)
  await expect(edit).toHaveAccessibleName('Profondità ' + topic.title + ' · Solo concetti')
  await expect
    .poll(async () => (await state(page)).book.course.scopes?.objectives[topic.id])
    .toMatchObject({
      explicit: false,
      depth: 'concept',
    })
  const add = page.getByRole('button', { name: 'Aggiungi test da 10 domande' })
  await expect(add).toBeEnabled()
  await add.click()
  await expect(add).toHaveCount(0)
  await page.reload()
  await card.getByRole('button', { name: 'Studia ' + part.title }).click()
  await expect(page.getByText('Domanda lampo', { exact: true })).toHaveCount(1)
  const plan = (await state(page)).book.place!.plan!
  expect(plan.filter((s) => s.phase === 'inline')).toHaveLength(1)
  expect(plan.filter((s) => s.phase === 'practice')).toHaveLength(1)
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await expect(page.getByText('Test di 10 domande', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('a depth change before starting leaves a pending step and one repair restores both parts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { path, contents } = await prepare(page, 'Review')
  const [module] = path.modules
  const [a, b] = module.parts
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const repair = button('Genera verifiche mancanti')
  await expect(repair).toHaveCount(0)
  for (const part of module.parts) {
    await page.getByRole('button', { name: 'Profondità ' + part.title }).click()
    const dialog = page.getByRole('dialog', { name: 'Profondità' })
    await dialog.getByLabel('Livello').selectOption('advanced')
    await dialog.getByRole('button', { name: 'Applica' }).click()
    await expect(repair).toBeEnabled()
  }
  await page.reload()
  await button('Studia ' + b.title).click()
  await button('Passa agli esercizi').click()
  await expect(page.getByRole('heading', { name: 'Verifica in attesa' })).toBeVisible()
  await button('Interrompi la lezione').click()
  await button('Sì').click()
  await expect(repair).toBeEnabled()
  const request = page.waitForRequest(
    (req) =>
      req.url().endsWith('/api/path') && req.method() === 'POST' && req.postDataJSON().action === 'repair',
  )
  await repair.click()
  expect((await request).postDataJSON().modules).toEqual([module.id])
  await expect(repair).toHaveCount(0, { timeout: 10000 })
  await page.reload()
  await expect(button('Studia ' + a.title)).toBeVisible()
  await expect(page.getByText('Verifica in attesa')).toHaveCount(0)
  await expect(button('Genera una sostituzione')).toHaveCount(0)
  const { book } = await state(page)
  const saved = await (await page.request.get('/api/path?book=' + book.id)).json()
  for (const part of module.parts) {
    const before = contents[part.id]
    const now = saved.contents[part.id]
    expect(now.exercises.slice(0, before.exercises.length)).toEqual(before.exercises)
    expect(now.lesson.blocks.slice(0, before.lesson.blocks.length)).toEqual(before.lesson.blocks)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await button('Studia ' + b.title).click()
  await button('Passa agli esercizi').click()
  await expect(page.getByText('Test di 10 domande', { exact: true })).toBeVisible()
})

test('advanced scope persists, requests only the missing requirement, and opens a short baseline', async ({
  page,
}) => {
  const { path, contents } = await prepare(page, 'Review')
  const [a, b] = path.modules[0].parts
  const { workspace, book, rev } = await state(page)
  const id = a.objectives[0].id
  book.course.attempts = contents[a.id].exercises
    .filter((e) => e.purpose === 'core' || e.purpose === 'inline')
    .map((e, i) => ({
      id: randomUUID(),
      sessionId: 'old',
      objectiveId: e.objectiveId,
      exerciseId: e.id,
      skill: e.skill,
      result: 'correct',
      day: shift(localDay(), i - 10),
      question: e.question,
      firstSubmission: true,
      origin: e.quick ? 'inline' : 'practice',
      assisted: false,
      seconds: 30,
      answer: 'Previous',
      feedback: e.explanation,
    }))
  const originalCount = book.course.attempts.length
  expect(statusFor(book.course, id, localDay()).confirmed).toBe(true)
  await post(page, 'state', { rev, workspace })
  await page.reload()
  const depth = page.getByRole('button', { name: 'Profondità Least privilege · Da esame' })
  await depth.click()
  const modal = page.getByRole('dialog', { name: 'Profondità' })
  await modal.getByLabel('Livello').selectOption('advanced')
  await modal
    .getByLabel('Obiettivo o eccezione facoltativa')
    .fill('motivare una scelta di accesso nei casi limite')
  await modal.getByRole('button', { name: 'Applica' }).click()
  await expect.poll(async () => (await state(page)).book.course.scopes?.objectives[id].depth).toBe('advanced')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Profondità Least privilege · Approfondito' })).toBeVisible()
  expect(statusFor((await state(page)).book.course, id, localDay()).attempted).toBe(false)
  const calls: string[] = []
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().endsWith('/api/path') &&
      request.postDataJSON().action === 'generate'
    )
      calls.push(request.postDataJSON().replace)
  })
  await page.getByRole('button', { name: 'Genera una sostituzione' }).click()
  const baseline = page.getByRole('button', { name: 'Verifica di partenza · 1 min' })
  await expect(baseline).toBeVisible()
  expect(calls).toEqual([id])
  const refreshed: { contents: Contents } = await (await page.request.get('/api/path?book=' + book.id)).json()
  expect(refreshed.contents[b.id]).toEqual(contents[b.id])
  expect(refreshed.contents[a.id].exercises).toHaveLength(contents[a.id].exercises.length + 1)
  await baseline.click()
  const question = refreshed.contents[a.id].exercises.at(-1)!
  expect(question.depth).toBe('advanced')
  expect(question.focus).toBe('motivare una scelta di accesso nei casi limite')
  if (question.type !== 'choice') throw Error('Expected a local baseline')
  await page.getByRole('button', { name: new RegExp(question.options.find((o) => o.correct)!.text) }).click()
  await completeGroup(page, 3)
  await page.getByRole('button', { name: 'Correggi', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.course.attempts.length).toBe(originalCount + 1)
  const checked = (await state(page)).book.course
  expect(statusFor(checked, id, localDay()).attempted).toBe(true)
  expect(statusFor(checked, id, localDay()).confirmed).toBe(false)
  await page.getByRole('button', { name: 'Termina', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.reload()
  await page.getByRole('button', { name: 'Annulla', exact: true }).click()
  await expect(depth).toBeVisible()
  await expect.poll(async () => (await state(page)).book.course.scopes?.objectives[id]).toBeUndefined()
  expect(statusFor((await state(page)).book.course, id, localDay()).confirmed).toBe(true)
})

test('a skipped quick hint follows the same item after reload and earns no delayed credit', async ({
  page,
}) => {
  const { path, contents } = await prepare(page, 'Review')
  const [part] = path.modules[0].parts
  const items = contents[part.id].exercises
  const concept = items.find((e) => e.purpose === 'inline')!
  const prior = items.find((e) => e.purpose === 'core' && e.skill === 'apply')!
  const quick = items.find((e) => e.purpose === 'reserve' && e.skill === 'apply')!
  const { workspace, book, rev } = await state(page)
  const today = localDay()
  // Four days since the same skill was tested. Only application is missing.
  const sessionId = randomUUID()
  book.course.attempts = [concept, prior].map((e): Attempt => ({
    ...itemIdentity(e),
    id: randomUUID(),
    sessionId,
    exerciseId: e.id,
    objectiveId: prior.objectiveId,
    day: shift(today, -4),
    skill: e.skill,
    result: e === concept ? 'correct' : 'incorrect',
    question: e.question,
    answer: e === concept ? 'Permessi minimi' : 'Accesso permanente',
    feedback: e.explanation,
    origin: e === concept ? 'inline' : 'practice',
    firstSubmission: true,
    assisted: false,
    previousAssistance: false,
    seconds: 45,
  }))
  const due = shift(today, -3)
  expect(statusFor(book.course, prior.objectiveId, today).due).toBe(due)
  await post(page, 'state', { rev, workspace })
  await page.goto('/')
  const panel = page.getByRole('region', { name: 'Ripasso' })
  const start = panel.getByRole('button', { name: 'Già ripassato?' })
  await start.click()
  await expect(page.getByRole('group', { name: /^Quesito / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Suggerimento', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.place?.inputs?.[quick.id]?.hint).toBe(true)
  await page.getByRole('button', { name: 'Salta e termina' }).click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.goto('/')
  await page.reload()
  const skipped = (await state(page)).book
  expect(skipped.course.attempts).toHaveLength(2)
  expect(skipped.runs?.at(-1)?.assistedItems).toEqual([quick.id])
  await start.click()
  await expect.poll(async () => (await state(page)).book.place?.exercises).toEqual([quick.id])
  await page.getByRole('button', { name: /Lettura della fattura fino a stasera/ }).click()
  await page.getByRole('button', { name: 'Correggi', exact: true }).click()
  await expect(page.getByText('La scadenza resta invariata.')).toBeVisible()
  await page.getByRole('button', { name: 'Termina', exact: true }).click()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.goto('/')
  await page.reload()
  const saved = (await state(page)).book
  expect(saved.course.attempts).toHaveLength(3)
  expect(saved.course.attempts.at(-1)).toMatchObject({
    exerciseId: quick.id,
    origin: 'quick',
    result: 'correct',
    firstSubmission: true,
    assisted: true,
    previousAssistance: true,
    previewed: true,
    dueBefore: due,
  })
  expect(statusFor(saved.course, prior.objectiveId, today).due).toBe(due)
  await expect(panel).toContainText('Verifica già usata oggi')
  await page.getByRole('navigation').getByRole('button', { name: 'Statistiche' }).click()
  await expect(page.getByText('Dati insufficienti', { exact: true })).toBeVisible()
})

test('an active scope replacement fills the pending step without restarting, undo restores the exact former plan', async ({
  page,
}) => {
  await prepare(page, 'Scope')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Studia Limitare i privilegi').click()
  await button('Troppo specifica').click()
  const original = (await state(page)).book.place!
  await button('Solo concetti per questo argomento').click()
  await button('Applica').click()
  await button('Passa agli esercizi').click()
  await expect(page.getByRole('heading', { name: 'Verifica in attesa' })).toBeVisible()
  await button('Genera una sostituzione').click()
  const stem = page.getByText('A cosa serve il privilegio minimo?', { exact: true })
  await expect(stem).toBeVisible({ timeout: 10000 })
  await expect
    .poll(async () => (await state(page)).book.place?.plan?.some((s) => s.phase === 'pending'))
    .toBe(false)
  await page.reload()
  await expect(stem).toBeVisible()
  const placed = (await state(page)).book.place!
  expect(placed.startedAt).toBe(original.startedAt)
  expect(placed.plan!.filter((s) => s.required && s.exerciseId)).toHaveLength(1)
  await button('Annulla').click()
  await expect.poll(async () => (await state(page)).book.place?.plan).toEqual(original.plan)
  await expect(page.getByRole('button', { name: /ISO 27001/ })).toBeVisible()
})
