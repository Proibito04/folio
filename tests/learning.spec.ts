import { randomUUID } from 'node:crypto'
import { completeGroup } from './grouped-choices'
import { expect, test, type Page } from '@playwright/test'
import { localDay, shift } from '../lib/dates'
import type { Contents, StudyPath } from '../lib/path'
import type { Exercise } from '../lib/path-schema'
import type { Notebook, Workspace } from '../lib/types'

const baseURL = 'http://127.0.0.1:3183'
test.use({ baseURL })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const option = (page: Page, text: string) =>
  page.getByRole('button').filter({ has: page.getByText(text, { exact: true }) })
const minute = 60_000
const reason = 'Sola lettura per il tempo necessario al controllo.'
const full = 'Modulo intero · 90 min con 10 min di pausa facoltativa'

async function state(page: Page) {
  const { workspace, rev }: { workspace: Workspace; rev: number } = await (
    await page.request.get('/api/state')
  ).json()
  return { workspace, rev, book: workspace.books.find((b) => b.id === workspace.current)! }
}
async function save(page: Page, workspace: Workspace, rev: number) {
  const response = await page.request.post('/api/state', {
    headers: { origin: baseURL },
    data: { workspace, rev },
  })
  expect(response.ok(), await response.text()).toBe(true)
}
function notebook(): Notebook {
  const id = randomUUID()
  return {
    id,
    course: {
      name: 'Sicurezza ' + id,
      examDate: shift(localDay(), 30),
      minutes: 50,
      format: 'Written',
      objectives: [],
      attempts: [],
      sources: [
        {
          id: randomUUID(),
          name: 'Appunti',
          kind: 'notes',
          fingerprint: id,
          questions: [],
          pages: [
            'Principi di sicurezza',
            'Least privilege limits permission to the minimum needed. Revoke access after the task.',
            'Defense in depth relies on independent controls.',
          ].map((text, i) => ({ number: i + 1, text })),
        },
      ],
    },
  }
}
async function seed(page: Page, book: Notebook) {
  const { workspace, rev } = await state(page)
  await save(page, { current: book.id, books: [...workspace.books, book] }, rev)
}

async function prepare(page: Page) {
  const book = notebook()
  await seed(page, book)
  await page.goto('/#percorso')
  await button(page, 'Autorizza').click()
  await button(page, 'Proponi i moduli').click()
  await button(page, 'Conferma il percorso').click()
  await button(page, 'Genera il modulo').click()
  await expect(button(page, full)).toBeVisible()
  const { path, contents }: { path: StudyPath; contents: Contents } = await (
    await page.request.get('/api/path?book=' + book.id)
  ).json()
  const [a, b] = path.modules[0].parts
  return { a, b, contents }
}

async function correct(page: Page, text?: string, count?: 3 | 4 | 5 | 10) {
  if (text) await option(page, text).click()
  if (count) await completeGroup(page, count)
  await button(page, 'Correggi').click()
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
  if (count) await expect(page.getByRole('status').filter({ hasText: count + ' su ' + count })).toBeVisible()
}

async function startModule(page: Page) {
  await page.clock.install()
  const data = await prepare(page)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + minute)
  await button(page, full).click()
  await expect(page.getByRole('heading', { name: data.a.title })).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place?.minutes).toBe(90)
  const place = (await state(page)).book.place!
  expect(place.parts).toEqual([data.a.id, data.b.id])
  expect(place.breakAt).toBeUndefined()
  expect(place.breakUntil).toBeUndefined()
  expect(place.deadline).toBeUndefined()
  await expect(page.getByRole('timer')).toHaveText('00:00 attivi')
  return { ...data, place }
}

async function answerAThroughScenario(page: Page) {
  await correct(page, 'Sola lettura sul report')
  await button(page, 'Passa agli esercizi').click()
  await page.getByLabel('Spazio 1').fill('privilege')
  await correct(page)
  await button(page, 'Avanti').click()
  await correct(page, 'Accesso al solo file richiesto', 10)
  await button(page, 'Avanti').click()
  await option(page, 'Lettura temporanea del registro').click()
  await expect(button(page, 'Correggi')).toBeDisabled()
  await page.getByLabel('La tua risposta').fill(reason)
}

async function answerBThroughMatch(page: Page) {
  await expect(page.getByText('Domanda lampo', { exact: true })).toHaveCount(0)
  await button(page, 'Passa agli esercizi').click()
  await page.getByRole('combobox', { name: 'Least privilege' }).selectOption('Permessi minimi')
  await page.getByRole('combobox', { name: 'Defense in depth' }).selectOption('Più strati')
  await expect(button(page, 'Correggi')).toBeDisabled()
  await page.getByRole('combobox', { name: 'Fail secure' }).selectOption('Blocco in caso di guasto')
  await correct(page)
  await button(page, 'Avanti').click()
}

test('opening theory preserves the draft and only assists the current unanswered exercise', async ({
  page,
}) => {
  await startModule(page)
  const open = button(page, 'Mostra la teoria')
  const theory = page.getByRole('dialog', { name: 'Teoria' })
  await open.click()
  await expect(theory.getByText('Solo i permessi necessari.', { exact: true })).toBeVisible()
  await expect(theory).not.toContainText('Domanda lampo')
  await page.keyboard.press('Escape')
  await expect(theory).toBeHidden()
  await expect(open).toBeFocused()
  await correct(page, 'Sola lettura sul report')

  await button(page, 'Passa agli esercizi').click()
  await page.getByLabel('Spazio 1').fill('privilege')
  await correct(page)
  await open.click()
  await button(page, 'Torna all’esercizio').click()
  await button(page, 'Avanti').click()
  await button(page, 'Salta').click()
  const url = page.url()
  const choice = option(page, 'Lettura temporanea del registro')
  await choice.click()
  await page.getByLabel('La tua risposta').fill(reason)
  await open.click()
  await expect(theory).toContainText('Ogni privilege in più è un rischio.')
  await expect(theory).not.toContainText('Darei la sola lettura fino a fine giornata.')
  await button(page, 'Torna all’esercizio').click()
  await expect(page).toHaveURL(url)
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('La tua risposta')).toHaveValue(reason)
  await correct(page)
  await expect
    .poll(async () => (await state(page)).book.course.attempts.map((a) => a.assisted))
    .toEqual([true, false, true])
})

test('browser history revisits lesson steps with their feedback, drafts and active time', async ({
  page,
}) => {
  const { a, place } = await startModule(page)
  const reading = page.url()
  await page.clock.fastForward(3000)
  await button(page, 'Passa agli esercizi').click()
  const first = page.url()
  await page.getByLabel('Spazio 1').fill('privilege')
  await correct(page)
  await expect(page).toHaveURL(first)
  await button(page, 'Avanti').click()
  const second = page.url()
  const choice = option(page, 'Accesso al solo file richiesto')
  await choice.click()
  await button(page, 'Salta').click()
  const third = page.url()
  expect(new Set([reading, first, second, third]).size).toBe(4)
  const draft = page.getByLabel('La tua risposta')
  await draft.fill(reason)
  await page.clock.fastForward(5000)
  await page.goBack()
  await expect(page).toHaveURL(second)
  await expect(choice).toHaveAttribute('aria-pressed', 'true')

  // Closing a dialog with Back must leave both the step and the forward entry intact.
  await button(page, 'Interrompi la lezione').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page).toHaveURL(second)
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(page).toHaveURL(third)
  await expect(draft).toHaveValue(reason)

  await page.goBack()
  await expect(choice).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(first)
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place?.step).toBe(1)
  await page.reload()
  await expect(button(page, 'Avanti')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(reading)
  await expect(page.getByRole('heading', { name: a.title })).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(first)
  await expect(button(page, 'Avanti')).toBeVisible()
  await page.goForward()
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await page.goForward()
  await expect(draft).toHaveValue(reason)
  await expect(page.getByRole('timer')).toHaveText('00:08 attivi')
  await expect
    .poll(async () => (await state(page)).book.place)
    .toMatchObject({
      id: place.id,
      step: 3,
      draft: reason,
      timing: { ['read:' + a.id]: 3, [place.plan![4].id]: 5 },
    })
  expect((await state(page)).book.course.attempts).toHaveLength(1)

  await button(page, 'Indietro').click()
  await expect(page).toHaveURL(second)
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Salta').click()
  await expect(page).toHaveURL(third)
  await expect(draft).toHaveValue(reason)
})

test('complete 90-minute module retains an optional break through reload and records the joint recap once', async ({
  page,
}) => {
  const { a, b, contents, place } = await startModule(page)
  const plan = place.plan!
  expect(plan.map((s) => s.phase)).toEqual([
    'read',
    'inline',
    'practice',
    'practice',
    'practice',
    'practice',
    'break',
    'read',
    'practice',
    'practice',
    'practice',
    'recap',
  ])
  for (const part of [a, b]) {
    const steps = plan.filter((s) => s.part === part.id)
    expect(steps[0].seconds).toBe(28 * 60)
    expect(steps.slice(1).reduce((n, s) => n + s.seconds, 0)).toBe(12 * 60)
  }
  await expect(page.getByText('Esempio svolto · facoltativo')).toBeVisible()
  await expect(page.getByText('Un altro esempio')).toBeHidden()
  await page.clock.fastForward(28 * minute)
  await answerAThroughScenario(page)
  await correct(page)
  await button(page, 'Avanti').click()
  await correct(page, 'Revoca dei permessi', 4)
  await page.clock.fastForward(12 * minute)
  await expect(page.getByRole('timer')).toHaveText('40:00 attivi')
  await button(page, 'Avanti').click()
  const begin = button(page, 'Inizia la parte B')
  await expect(begin).toBeEnabled()
  await expect(page.getByRole('timer')).toHaveText('10:00')
  await expect.poll(async () => (await state(page)).book.place?.step).toBe(5)
  await page.clock.fastForward(5 * minute)
  await page.reload()
  await expect(page.getByRole('timer')).toHaveText('05:00')
  await expect(begin).toBeEnabled()
  expect((await state(page)).book.place).toMatchObject({
    id: place.id,
    plan,
    step: 5,
    seconds: 40 * 60,
    startedAt: place.startedAt,
    breakUntil: place.startedAt! + 50 * minute,
  })
  await page.clock.fastForward(5 * minute - 1000)
  await expect(page.getByRole('timer')).toHaveText('00:01')
  await expect(begin).toBeEnabled()
  await page.clock.runFor(1000)
  await begin.press('Enter')
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await expect(button(page, 'Indietro')).toHaveCount(0)
  await expect(page.getByRole('timer')).toHaveText('40:00 attivi')
  await page.clock.fastForward(28 * minute)
  await answerBThroughMatch(page)
  await correct(page, 'Controlli indipendenti sul archivio', 10)
  await button(page, 'Avanti').click()
  await correct(page, 'Controlli indipendenti sul registro', 5)
  await button(page, 'Avanti').click()
  await expect(page.getByText('Riepilogo delle due parti · 3 min')).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Come colleghi privilegi minimi e controlli indipendenti?' }),
  ).toBeVisible()
  await page
    .getByLabel('La tua risposta')
    .fill('Sola lettura per un giorno e controlli indipendenti per limitare il rischio nel tempo.')
  await page.clock.fastForward(23 * minute)
  await expect(page.getByRole('timer')).toHaveText('91:00 attivi')
  await correct(page)
  await button(page, 'Mostra la teoria').click()
  const theory = page.getByRole('dialog', { name: 'Teoria' })
  for (const part of [a, b])
    await expect(theory.getByRole('heading', { name: part.objectives[0].title, exact: true })).toBeVisible()
  await button(page, 'Torna all’esercizio').click()
  await button(page, 'Termina').click()
  await expect(page.getByRole('heading', { name: 'Sessione completata' })).toBeVisible()
  await expect(page.getByText('Hai completato tutte le parti del percorso.')).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  await page.reload()
  await expect(page.getByText('Hai completato tutte le parti del percorso.')).toBeVisible()
  const { book } = await state(page)
  expect(book.runs).toMatchObject([
    {
      id: place.id,
      status: 'finished',
      planned: 90 * 60,
      seconds: 91 * 60,
      elapsed: 101 * 60,
      steps: plan,
      missed: [],
    },
  ])
  expect(book.completions).toMatchObject([{ id: place.id, seconds: 91 * 60 }])
  const timing = book.runs![0].timing
  expect(timing.break).toBeUndefined()
  expect(Object.values(timing).reduce((n, s) => n + s, 0)).toBe(91 * 60)
  const attempts = book.course.attempts
  expect(attempts.map((t) => t.exerciseId)).toEqual(plan.flatMap((s) => s.exerciseId ?? []))
  expect(attempts).toHaveLength(9)
  expect(attempts.every((t) => t.sessionId === place.id && t.firstSubmission && t.result === 'correct')).toBe(
    true,
  )
  expect(attempts.filter((t) => t.origin === 'inline')).toHaveLength(1)
  expect(attempts.filter((t) => t.origin === 'recap')).toMatchObject([
    {
      exerciseId: contents[b.id].exercises.find((e) => e.purpose === 'joint')!.id,
      seconds: 23 * 60,
      objectiveId: b.objectives[0].id,
      linkedObjectiveId: a.objectives[0].id,
    },
  ])
})

test('studying past 40 and 90 minutes keeps a late grade on A and an editable draft on B', async ({
  page,
}) => {
  const { a, b, contents, place } = await startModule(page)
  await answerAThroughScenario(page)
  const scenario = contents[a.id].exercises.find((e) => e.type === 'choiceJustify')!
  const { promise, resolve } = Promise.withResolvers<void>()
  await page.route(
    '**/api/path',
    async (route) => {
      const response = await route.fetch()
      await promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await page.clock.fastForward(40 * minute - 1000)
  const grading = page.waitForRequest('**/api/path')
  await button(page, 'Correggi').click()
  const submission = (await grading).postDataJSON()
  expect(submission).toMatchObject({ action: 'grade', exercise: scenario.id, answer: reason })
  await page.clock.runFor(1000)
  const begin = button(page, 'Inizia la parte B')
  await expect(page.getByRole('timer')).toHaveText('40:00 attivi')
  await expect(begin).toHaveCount(0)
  await button(page, 'Salta').click()
  await button(page, 'Salta').click()
  await expect.poll(async () => (await state(page)).book.place?.inputs?.[scenario.id]?.draft).toBe(reason)
  await begin.click()
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText('40:00 attivi')
  await button(page, 'Passa agli esercizi').click()
  for (let i = 0; i < 3; i++) await button(page, 'Salta').click()
  const draft = 'Le barriere indipendenti proteggono'
  const answer = page.getByLabel('La tua risposta')
  await answer.fill(draft)
  await expect.poll(async () => (await state(page)).book.place?.draft).toBe(draft)
  resolve()
  await expect
    .poll(async () => (await state(page)).book.course.attempts.at(-1))
    .toMatchObject({
      id: submission.attemptId,
      exerciseId: scenario.id,
      sessionId: place.id,
      objectiveId: a.objectives[0].id,
      reasonText: reason,
      result: 'correct',
      origin: 'practice',
      response: { selected: [submission.selected] },
    })
  await expect(answer).toHaveValue(draft)
  await page.clock.fastForward(51 * minute)
  await expect(page.getByRole('timer')).toHaveText('91:00 attivi')
  await expect(answer).toBeEditable()
  await expect(button(page, 'Correggi')).toBeEnabled()
  await button(page, 'Salva ed esci').click()
  await expect(button(page, 'Continua')).toBeEnabled()
  const saved = (await state(page)).book
  expect(saved.place).toMatchObject({ id: place.id, draft, paused: true, seconds: 91 * 60, plan: place.plan })
  expect(saved.place?.inputs?.[scenario.id]).toBeUndefined()
  expect(saved.course.attempts).toHaveLength(4)
  expect(saved.completions).toBeUndefined()
  await page.reload()
  await button(page, 'Continua').click()
  await expect(answer).toHaveValue(draft)
  await expect(page.getByRole('timer')).toHaveText('91:00 attivi')
  await page.clock.fastForward(minute)
  await expect.poll(async () => (await state(page)).book.place?.seconds).toBe(92 * 60)
  expect((await state(page)).book.course.attempts).toEqual(saved.course.attempts)
})

test('single-part completion offers B beside a due review, and interrupting B returns to unfinished work', async ({
  page,
}) => {
  await page.clock.install()
  await page.setViewportSize({ width: 375, height: 812 })
  const { a, b, contents } = await prepare(page)
  const { book, workspace, rev } = await state(page)
  // Reviewing an item from B must never satisfy the corresponding lesson requirement.
  const reviewed = contents[b.id].exercises.find((e) => e.type === 'match')!
  book.course.attempts.push({
    id: randomUUID(),
    sessionId: 'earlier-review',
    day: shift(localDay(), -2),
    origin: 'review',
    firstSubmission: true,
    objectiveId: reviewed.objectiveId,
    exerciseId: reviewed.id,
    skill: reviewed.skill,
    question: reviewed.question,
    answer: 'Defense in depth → Più strati',
    result: 'correct',
    assisted: false,
    feedback: reviewed.explanation,
    seconds: 45,
  })
  await save(page, workspace, rev)
  await page.reload()
  const next = page.getByRole('region', { name: 'Prossima lezione' })
  const review = page.getByRole('region', { name: 'Ripasso', exact: true })
  const start = next.getByRole('button', { name: 'Inizia la lezione' })
  await expect(next).toContainText(a.title)
  await expect(review).toContainText('1 argomento in scadenza')
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + minute)
  await start.click()
  await expect(page.getByText('Un altro esempio')).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place?.minutes).toBe(50)
  const place = (await state(page)).book.place!
  expect(place.deadline).toBeUndefined()
  expect(place.breakAt).toBeUndefined()
  expect(place.plan!.map((s) => s.phase)).toEqual([
    'read',
    'inline',
    'practice',
    'practice',
    'practice',
    'recap',
  ])
  expect(place.plan![0].seconds).toBe(35 * 60)
  expect(place.plan!.slice(1).reduce((n, s) => n + s.seconds, 0)).toBe(15 * 60)
  await answerAThroughScenario(page)
  await page.clock.fastForward(51 * minute)
  await expect(page.getByRole('timer')).toHaveText('51:00 attivi')
  await correct(page)
  await button(page, 'Avanti').click()
  await expect(page.getByText('Riepilogo della parte · 6 min')).toBeVisible()
  await page.getByLabel('La tua risposta').fill('Sola lettura sul report fino a fine giornata.')
  await correct(page)
  await button(page, 'Termina').click()
  const completed = page.getByRole('heading', { name: 'Sessione completata' })
  await expect(completed).toBeVisible()
  await expect(next).toContainText(b.title)
  await expect(next).toContainText('50 min')
  await expect(review).toContainText('Defense in depth')
  await expect(review.getByRole('button', { name: 'Ripassa · 5 min' })).toBeEnabled()
  await start.press('Enter')
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await answerBThroughMatch(page)
  await correct(page, 'Controlli indipendenti sul archivio', 10)
  await button(page, 'Avanti').click()
  await button(page, 'Interrompi la lezione').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sì' }).click()
  await expect(button(page, 'Rifai ' + b.title)).toBeVisible()
  await expect(completed).toHaveCount(0)
  await expect(button(page, 'Torna al percorso')).toHaveCount(0)
  const remaining = next.getByRole('button', { name: 'Completa 1 esercizio' })
  await expect(remaining).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
  const saved = (await state(page)).book
  const scenario = contents[b.id].exercises.find((e) => e.purpose === 'core' && e.skill === 'apply')!
  const recap = contents[b.id].exercises.find((e) => e.purpose === 'recap')!
  expect(saved.runs).toMatchObject([
    { id: place.id, status: 'finished', missed: [] },
    { status: 'interrupted', missed: [scenario.id, recap.id] },
  ])
  expect(saved.completions).toMatchObject([{ id: place.id, seconds: 51 * 60 }])
  await page.reload()
  await expect(remaining).toBeVisible()
  await button(page, 'Today').click()
  await expect(next).toContainText(b.title)
  await expect(button(page, 'Riprendi il riepilogo · 6 min')).toBeVisible()
  await remaining.click()
  await expect(option(page, 'Controlli indipendenti sul registro')).toBeVisible()
  await expect
    .poll(async () => (await state(page)).book.place?.plan?.map((s) => s.exerciseId))
    .toEqual([scenario.id])
  await correct(page, 'Controlli indipendenti sul registro', 5)
  await button(page, 'Termina').click()
  await expect(page.getByText('Hai completato tutte le parti del percorso.')).toBeVisible()
  await button(page, 'Riprendi il riepilogo · 6 min').click()
  await expect(page.getByText('Quali controlli scegli per Marta?')).toBeVisible()
  await page.getByLabel('La tua risposta').fill(reason)
  await page.clock.fastForward(7 * minute)
  await expect(page.getByRole('timer')).toHaveText('07:00 attivi')
  await correct(page)
  await button(page, 'Termina').click()
  await expect(completed).toBeVisible()
  await expect.poll(async () => (await state(page)).book.runs?.length).toBe(4)
  await page.reload()
  await expect(button(page, 'Rifai ' + b.title)).toBeVisible()
  await expect(next).toHaveCount(0)
  await expect(page.getByText('Hai completato tutte le parti del percorso.')).toBeVisible()
  await expect(page.getByText('Riepilogo da completare')).toHaveCount(0)
})

// A pre-plan course. Only the old generated content is served by this fixture.
// Progress, attempts, language settings and conflict checks go to SQLite.
async function pausedLegacy(page: Page) {
  const book = notebook()
  const refs = [{ sourceId: book.course.sources[0].id, page: 2 }]
  const objective = {
    id: 'access',
    title: 'Least privilege',
    description: 'Limitare gli accessi',
    apply: true,
    refs,
  }
  const part = { id: 'permissions', title: 'Autorizzazioni', objectives: [objective] }
  const module = { id: 'security', title: 'Sicurezza', goal: 'Accessi sicuri', parts: [part] }
  const shared = {
    objectiveId: objective.id,
    skill: 'apply',
    difficulty: 2,
    refs,
    focus: 'Permesso temporaneo',
    hint: 'Pensa alla durata.',
    explanation: 'Il permesso scade al termine del lavoro.',
  } as const
  const steps = ['Definisci il compito', 'Concedi il permesso', 'Revoca il permesso']
  const choices = [
    { text: 'Amministrazione', correct: false, why: 'Permette anche modifiche.' },
    { text: 'Sola lettura', correct: true, why: 'Il documento va solo letto.' },
    { text: 'Accesso permanente', correct: false, why: 'Supera la durata del compito.' },
  ]
  const single = {
    ...shared,
    id: 'single',
    type: 'choice',
    question: 'Quale livello basta per leggere un documento?',
    options: choices,
  } satisfies Exercise
  const written = {
    ...shared,
    id: 'written',
    type: 'case',
    question: 'Quale autorizzazione dai?',
    questionEn: 'What access would you grant?',
    context: 'Il revisore controlla una fattura oggi.',
    contextEn: 'The auditor checks one invoice today.',
    model: 'Sola lettura fino a stasera.',
    modelEn: 'Read-only access until tonight.',
    criteria: ['Limita la durata'],
  } satisfies Exercise
  const multi = {
    ...shared,
    id: 'multi',
    type: 'choice',
    question: 'Quali vincoli scegli per il revisore?',
    options: [...choices, { text: 'Scadenza oggi', correct: true, why: 'Il controllo finisce oggi.' }],
  } satisfies Exercise
  const order = {
    ...shared,
    id: 'legacy-order',
    type: 'order',
    question: 'Ordina le azioni.',
    steps,
  } satisfies Exercise
  const exercises: Exercise[] = [single, written, multi, order]
  const contents: Contents = {
    [part.id]: {
      images: 0,
      exercises,
      lesson: {
        blocks: [{ type: 'text', text: 'Concedi solo i permessi necessari.' }],
        summary: ['Limita i permessi.'],
        practice: exercises,
      },
    },
  }
  const draft = 'I would grant read-only access'
  book.place = {
    id: 'paused',
    kind: 'study',
    paused: true,
    parts: [part.id],
    exercises: [],
    seconds: 742,
    stepStarted: 720,
    step: 2,
    draft,
    inputs: { written: { draft, confidence: 2 }, multi: { response: { selected: [1] } } },
  }
  book.course.guided = true
  book.course.objectives = [
    { ...objective, chapter: module.title, guided: true, minutes: 30, prerequisites: [], bothSkills: true },
  ]
  book.course.attempts = [
    {
      id: 'original',
      sessionId: book.place.id,
      objectiveId: objective.id,
      exerciseId: single.id,
      day: localDay(),
      skill: 'apply',
      result: 'incorrect',
      question: single.question,
      answer: choices[0].text,
      feedback: single.explanation,
      response: { selected: [0] },
      seconds: 28,
      assisted: false,
    },
  ]
  await seed(page, book)
  await page.route('**/api/path?book=' + book.id, async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    const path: StudyPath = { ...data.path, lang: 'en', modules: [module], covered: [refs[0].sourceId] }
    await route.fulfill({ response, json: { ...data, path, ready: [part.id], contents } })
  })
  return { book, written, choices, steps, draft }
}

test('a paused bilingual course keeps its old cursor, selections, feedback and ordering through retries', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { book, written, choices, steps, draft } = await pausedLegacy(page)
  await page.clock.install()
  await page.goto('/#percorso')
  await expect(page.getByText('Passaggio 3 · 12:22 di studio')).toBeVisible()
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + minute)
  await page.reload()
  const before = await state(page)
  expect(before.book.place).toEqual(book.place)
  await button(page, 'Riprendi lezione').press('Enter')
  const answer = page.getByLabel('La tua risposta')
  await expect(answer).toHaveValue(draft)
  await expect(page.getByText(written.questionEn)).toBeVisible()
  await expect(page.getByText(written.contextEn)).toBeVisible()
  await expect(button(page, 'Abbastanza')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Italiano').click()
  await expect(page.getByText(written.question)).toBeVisible()
  await expect(page.getByText(written.context)).toBeVisible()
  await expect(answer).toHaveValue(draft)
  await expect
    .poll(async () => (await (await page.request.get('/api/path?book=' + book.id)).json()).path.answerLang)
    .toBe('it')
  await page.clock.runFor(3000)
  await button(page, 'Salva ed esci').click()
  await expect(button(page, 'Continua')).toBeEnabled()
  await page.reload()
  await button(page, 'Continua').click()
  await expect(page.getByText(written.question)).toBeVisible()
  await expect(answer).toHaveValue(draft)
  await expect(page.getByRole('timer')).toContainText('12:25')
  await button(page, 'Indietro').click()
  await expect(option(page, choices[0].text)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(choices[0].why)).toBeVisible()
  const correction = page.getByRole('group', { name: 'Correzione', exact: true })
  await expect(correction).toContainText('B. Sola lettura')
  await expect(correction).toContainText(choices[1].why)
  await button(page, 'Riprova').click()
  await expect(correction).toHaveCount(0)
  await expect(button(page, 'B Sola lettura')).toBeEnabled()
  await correct(page, choices[1].text)
  await expect(page.getByText(choices[1].why)).toBeVisible()
  await button(page, 'Avanti').click()
  await expect(answer).toHaveValue(draft)
  await button(page, 'Salta').click()

  const selected = option(page, choices[1].text)
  const wrong = option(page, choices[2].text)
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await wrong.press('Space')
  await expect
    .poll(async () => (await state(page)).book.place?.inputs?.multi?.response?.selected)
    .toEqual([1, 2])
  await page.reload()
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(wrong).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Correggi').click()
  await expect(page.getByText(choices[1].why)).toBeVisible()
  await expect(page.getByText(choices[2].why)).toBeVisible()
  await expect(correction).toContainText('Risposte corrette')
  await expect(correction).toContainText('B. Sola lettura')
  await expect(correction).toContainText('D. Scadenza oggi')
  await expect(correction).toContainText('Il controllo finisce oggi.')
  await expect(correction).not.toContainText(choices[2].text)
  await expect(button(page, 'Mostra la soluzione')).toHaveCount(0)
  await expect.poll(async () => (await state(page)).book.course.attempts.at(-1)?.exerciseId).toBe('multi')
  await page.reload()
  await expect(correction).toContainText('D. Scadenza oggi')
  await expect(page.getByText(choices[2].why)).toBeVisible()
  await button(page, 'Riprova').click()
  await expect(correction).toHaveCount(0)
  await button(page, 'B Sola lettura').click()
  await button(page, 'D Scadenza oggi').click()
  await correct(page)
  await button(page, 'Avanti').click()

  const list = page.getByRole('article').getByRole('listitem')
  const initial = [steps[1], steps[0], steps[2]]
  const changed = [steps[1], steps[2], steps[0]]
  await expect(list).toHaveText(initial)
  await button(page, 'Sposta giù: ' + steps[0]).press('Enter')
  await expect
    .poll(async () => (await state(page)).book.place?.inputs?.['legacy-order']?.response?.texts)
    .toEqual(changed)
  await page.reload()
  await expect(list).toHaveText(changed)
  await button(page, 'Correggi').click()
  await expect(page.getByText('Parzialmente corretta')).toBeVisible()
  await expect(correction).toContainText('Il permesso scade al termine del lavoro.')
  const panel = page.getByRole('region', { name: 'Soluzione' })
  await button(page, 'Mostra la soluzione').click()
  await expect(panel.getByRole('listitem')).toHaveText(steps)
  await expect.poll(async () => (await state(page)).book.place?.inputs?.['legacy-order']?.solution).toBe(true)
  await page.reload()
  await expect(panel.getByRole('listitem')).toHaveText(steps)
  await button(page, 'Riprova').click()
  await expect(panel).toHaveCount(0)
  await expect(list).toHaveText(initial)
  await button(page, 'Sposta su: ' + steps[0]).click()
  await correct(page)
  await expect.poll(async () => (await state(page)).book.course.attempts.length).toBe(6)

  // A stale full save or progress patch must not revive the initial pause.
  const index = before.workspace.books.findIndex((b) => b.id === book.id)
  for (const payload of [
    { workspace: before.workspace },
    { index, id: book.id, progress: { place: book.place } },
  ]) {
    const stale = await page.request.post('/api/state', {
      headers: { origin: baseURL },
      data: { rev: before.rev, ...payload },
    })
    expect(stale.status()).toBe(409)
  }
  await page.reload()
  await expect(list).toHaveText(steps)
  const saved = (await state(page)).book
  expect(saved.place?.plan).toBeUndefined()
  expect(saved.place).toMatchObject({ step: 4, seconds: 745, inputs: { written: { draft } } })
  const attempts = saved.course.attempts
  expect(attempts[0]).toEqual(book.course.attempts[0])
  expect(attempts.map((t) => t.response)).toEqual([
    { selected: [0] },
    { selected: [1] },
    { selected: [1, 2] },
    { selected: [1, 3] },
    { texts: changed },
    { texts: steps },
  ])
  for (const i of [1, 3, 5]) {
    expect(attempts[i]).toMatchObject({
      exerciseId: attempts[i - 1].exerciseId,
      firstSubmission: false,
      retryOf: attempts[i - 1].id,
      previousAssistance: true,
      assisted: true,
      result: 'correct',
    })
  }
})

test('old lesson deadlines cannot interrupt part A or lose its unfinished selection and reason', async ({
  page,
}) => {
  const { a, contents, place } = await startModule(page)
  const { workspace, rev, book } = await state(page)
  book.place = {
    ...place,
    breakAt: place.startedAt! + 40 * minute,
    breakUntil: place.startedAt! + 50 * minute,
    deadline: place.startedAt! + 90 * minute,
  }
  await save(page, workspace, rev)
  await page.reload()
  await answerAThroughScenario(page)
  const scenario = contents[a.id].exercises.find((e) => e.type === 'choiceJustify')!
  await page.clock.fastForward(93 * minute)
  await expect(page.getByRole('timer')).toHaveText('93:00 attivi')
  await expect.poll(async () => (await state(page)).book.place?.seconds).toBe(93 * 60)
  await page.reload()
  await expect(page.getByLabel('La tua risposta')).toHaveValue(reason)
  await button(page, 'Salta').click()
  await button(page, 'Salta').click()
  await expect(page.getByRole('timer')).toHaveText('10:00')
  await page.clock.fastForward(7 * minute)
  await button(page, 'Inizia la parte B').click()
  await expect(page.getByRole('timer')).toHaveText('93:00 attivi')
  await button(page, 'Passa agli esercizi').click()
  for (let i = 0; i < 3; i++) await button(page, 'Salta').click()
  await button(page, 'Salta e termina').click()
  await expect
    .poll(async () => (await state(page)).book.runs?.[0]?.unfinished?.[scenario.id]?.draft)
    .toBe(reason)
  await page.reload()
  await button(page, 'Completa 1 esercizio').click()
  await expect(page.getByLabel('La tua risposta')).toHaveValue(reason)
  await expect(option(page, 'Lettura temporanea del registro')).toHaveAttribute('aria-pressed', 'true')
  await correct(page)
  await button(page, 'Termina').click()
  await expect.poll(async () => (await state(page)).book.runs?.[1]?.purpose).toBe('remaining')
})

async function finishAEarly(page: Page) {
  const data = await startModule(page)
  await answerAThroughScenario(page)
  await correct(page)
  await button(page, 'Mostra la soluzione').click()
  await expect(page.getByRole('region', { name: 'Soluzione' })).toHaveText(
    /^Risposta corretta · [A-F]\s*Darei la sola lettura fino a fine giornata\.$/,
  )
  await button(page, 'Avanti').click()
  await correct(page, 'Revoca dei permessi', 4)
  await button(page, 'Avanti').click()
  await expect(page.getByRole('heading', { name: 'Parte B pronta' })).toBeVisible()
  await expect(button(page, 'Inizia la parte B')).toBeEnabled()
  await expect(page.getByRole('timer')).toHaveText('10:00')
  return data
}

test('finishing A early still offers an exit to study B in another session', async ({ page }) => {
  await finishAEarly(page)
  await button(page, 'Concludi qui e studia la parte B più tardi').click()
  await expect(page.getByRole('region', { name: 'Prossima lezione' })).toContainText('Difendere a strati')
  await expect.poll(async () => (await state(page)).book.runs?.[0]?.status).toBe('finished')
})

test('an early break is optional after reload and cannot interrupt B later at minute 40', async ({
  page,
}) => {
  const { b, place } = await finishAEarly(page)
  await expect
    .poll(async () => (await state(page)).book.place?.breakUntil)
    .toBe(place.startedAt! + 10 * minute)
  await page.clock.fastForward(2 * minute)
  await page.reload()
  await expect(page.getByRole('timer')).toHaveText('08:00')
  await button(page, 'Inizia la parte B').press('Enter')
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText('00:00 attivi')
  await page.goBack()
  await expect(page.getByRole('timer')).toHaveText('08:00')
  await page.goForward()
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await page.clock.fastForward(40 * minute)
  await expect(page.getByRole('timer')).toHaveText('40:00 attivi')
  await expect(page.getByRole('heading', { name: b.title })).toBeVisible()
  await expect.poll(async () => (await state(page)).book.place?.seconds).toBe(40 * 60)
})

test('mobile mixed test saves an out-of-order draft and counts a partial 9/10 as one exercise', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { a, contents } = await prepare(page)
  const check = contents[a.id].exercises.find((e) => e.choiceCount === 10)
  if (check?.type !== 'choice' || check.followUps?.length !== 9) throw Error('Expected ten questions')
  const questions = [check, ...check.followUps]
  await button(page, 'Studia ' + a.title).click()
  await button(page, 'Passa agli esercizi').click()
  await button(page, 'Salta').click()
  const item = (n: number) => page.getByRole('group', { name: 'Quesito ' + n + ' di 10', exact: true })
  const submit = button(page, 'Correggi')
  await expect(page.getByText('Test di 10 domande', { exact: true })).toBeVisible()
  await expect(page.getByText('Scegli una risposta.', { exact: true })).toHaveCount(5)
  await expect(item(1)).toContainText('Riconosci')
  await expect(item(4)).toContainText('Confronta')
  await expect(item(10)).toContainText('Nuovo scenario')
  await expect(submit).toBeDisabled()

  // Select both answers to the last question first and restore the sparse draft.
  const answers = questions.map((q) => q.options.flatMap((o, i) => (o.correct ? [i] : [])))
  expect(answers[9]).toHaveLength(2)
  for (const index of answers[9]) await item(10).getByRole('button').nth(index).click()
  await expect(button(page, 'Mostra la teoria')).toBeInViewport()
  await button(page, 'Mostra la teoria').click()
  await expect(button(page, 'Torna all’esercizio')).toBeInViewport()
  await button(page, 'Torna all’esercizio').click()
  await expect(item(10)).toBeInViewport()
  await expect(submit).toBeDisabled()
  await expect
    .poll(async () => (await state(page)).book.place?.inputs?.[check.id]?.response)
    .toEqual({ selected: [], moreSelected: [...Array.from({ length: 8 }, () => []), answers[9]] })
  await page.reload()
  for (const index of answers[9])
    await expect(item(10).getByRole('button').nth(index)).toHaveAttribute('aria-pressed', 'true')
  await expect(submit).toBeDisabled()
  expect((await state(page)).book.course.attempts).toHaveLength(0)

  // A new single choice replaces the first. Leave one multiple choice incomplete.
  const wrong = check.options.findIndex((o) => !o.correct)
  await item(1).getByRole('button').nth(wrong).click()
  answers[1] = answers[1].slice(0, 1)
  for (let i = 0; i < 9; i++) {
    await expect(submit).toBeDisabled()
    for (const index of answers[i])
      await item(i + 1)
        .getByRole('button')
        .nth(index)
        .click()
  }
  await expect(item(1).getByRole('button').nth(wrong)).toHaveAttribute('aria-pressed', 'false')
  const correction = page.getByRole('group', { name: 'Correzione', exact: true })
  await expect(correction).toHaveCount(0)
  await expect(submit).toBeEnabled()
  await submit.click()
  const verdict = page.getByRole('status').filter({ hasText: 'Parzialmente corretta' })
  await expect(verdict).toContainText('9 su 10')
  await expect(page.getByText('Da rivedere', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Risposta corretta', { exact: true })).toHaveCount(9)
  await expect(correction).toHaveCount(1)
  await expect(item(2).getByRole('group', { name: 'Correzione' })).toBeVisible()
  for (const [i, option] of questions[1].options.entries()) {
    if (!option.correct) continue
    await expect(correction).toContainText('ABCDEF'[i] + '. ' + option.text)
    await expect(correction).toContainText(option.why)
    await expect(item(2).getByRole('button').nth(i)).toHaveAttribute(
      'aria-pressed',
      String(answers[1].includes(i)),
    )
  }
  await expect(page.getByText(check.explanation, { exact: true })).toHaveCount(1)
  await button(page, 'Vai al primo errore · Quesito 2').press('Enter')
  await expect(item(2).getByRole('heading')).toBeFocused()
  await expect(correction).toBeInViewport()
  await expect.poll(async () => (await state(page)).book.course.attempts.length).toBe(1)
  await page.reload()
  await expect(verdict).toContainText('9 su 10')
  await expect(item(2).getByRole('group', { name: 'Correzione' })).toContainText('Risposte corrette')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await button(page, 'Interrompi la lezione').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sì' }).click()
  await expect(page.getByText(/1 di 4 esercizi/)).toBeVisible()
  await expect(button(page, 'Completa 3 esercizi')).toBeVisible()
  expect((await state(page)).book.course.attempts).toMatchObject([
    {
      exerciseId: check.id,
      origin: 'practice',
      result: 'partial',
      firstSubmission: true,
      response: { selected: answers[0], moreSelected: answers.slice(1) },
    },
  ])
})
