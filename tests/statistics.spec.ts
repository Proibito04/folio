import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { localDay, shift } from '../lib/dates'
import { buildPlan, itemIdentity, requiredStudy } from '../lib/session'
import type { Contents, StudyPath } from '../lib/path'
import type { Attempt, Notebook, Run, Workspace } from '../lib/types'

const baseURL = 'http://127.0.0.1:3184'
test.use({ baseURL })
test.describe.configure({ mode: 'serial' })

async function state(page: Page) {
  const { workspace, rev }: { workspace: Workspace; rev: number } = await (
    await page.request.get('/api/state')
  ).json()
  return { workspace, rev, book: workspace.books.find((b) => b.id === workspace.current)! }
}

async function save(page: Page, workspace: Workspace, rev: number) {
  const reply = await page.request.post('/api/state', {
    headers: { origin: baseURL },
    data: { workspace, rev },
  })
  expect(reply.ok(), await reply.text()).toBe(true)
}

async function prepare(page: Page) {
  const { workspace, rev } = await state(page)
  const id = randomUUID()
  const book: Notebook = {
    id,
    course: {
      name: 'Sicurezza',
      examDate: shift(localDay(), 30),
      minutes: 50,
      format: 'Written',
      attempts: [],
      objectives: [],
      sources: [
        {
          id: randomUUID(),
          fingerprint: id,
          name: 'Principi di sicurezza',
          kind: 'notes',
          questions: [],
          pages: [
            'Course outline',
            'Least privilege limits permission to the minimum needed.',
            'Defense in depth relies on independent controls.',
          ].map((text, i) => ({ number: i + 1, text })),
        },
      ],
    },
  }
  await save(page, { current: id, books: [...workspace.books, book] }, rev)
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

// Backdate only synthetic history. The path, stored exercise identifiers and
// selectable review pool all come from the normal local provider and API.
function addHistory(book: Notebook, path: StudyPath, contents: Contents) {
  const [a, b] = path.modules[0].parts
  const day = (ago: number) => shift(localDay(), -ago)
  const exercises = [a, b].flatMap((p) => contents[p.id].exercises)
  const omitted = contents[a.id].exercises.find((e) => e.type === 'cloze')!
  const repeat = contents[b.id].exercises.find((e) => e.type === 'match')!
  const attempts = book.course.attempts
  function study(parts: string[], minutes: number, ago: number): Run {
    const id = randomUUID()
    const steps = buildPlan(parts, minutes, contents, [])
    const timing: Record<string, number> = {}
    const missed: string[] = []
    for (const step of steps) {
      if (step.phase === 'read') timing[step.id] = step.seconds
      const e = exercises.find((item) => item.id === step.exerciseId)
      if (!e) continue
      if (!requiredStudy(e) || e.id === omitted.id || (minutes === 50 && e.id !== repeat.id)) {
        if (step.required) missed.push(step.id)
        continue
      }
      timing[e.id] = e.seconds!
      attempts.push({
        ...itemIdentity(e),
        id: randomUUID(),
        sessionId: id,
        exerciseId: e.id,
        objectiveId: e.objectiveId,
        day: day(ago),
        skill: e.skill,
        origin: e.quick ? 'inline' : 'practice',
        firstSubmission: true,
        question: e.question,
        answer: 'Permessi minimi',
        feedback: e.explanation,
        result: 'correct',
        assisted: e.id === repeat.id,
        previousAssistance: false,
        seconds: e.seconds!,
      })
    }
    const seconds = Object.values(timing).reduce((a, b) => a + b, 0)
    return {
      id,
      kind: 'study',
      day: day(ago),
      status: minutes === 50 ? 'interrupted' : 'finished',
      seconds,
      elapsed: minutes === 50 ? 2280 : 5400,
      planned: minutes * 60,
      steps,
      timing,
      missed,
    }
  }
  book.runs = [study([a.id, b.id], 90, 13), study([b.id], 50, 10)]
  book.completions = []
  function review(ago: number, skill: Attempt['skill'], question: string, miss = false) {
    const sessionId = randomUUID()
    book.completions!.push({ id: sessionId, kind: 'review', day: day(ago), seconds: 120 })
    attempts.push({
      id: randomUUID(),
      sessionId,
      exerciseId: randomUUID(),
      objectiveId: a.objectives[0].id,
      day: day(ago),
      skill,
      origin: 'review',
      firstSubmission: true,
      assisted: false,
      previousAssistance: false,
      fingerprint: question.toLowerCase(),
      question,
      seconds: 120,
      result: miss ? 'incorrect' : 'correct',
      answer: miss ? 'Lettura permanente' : 'Lettura temporanea',
      feedback: 'Revoca il permesso alla fine del turno.',
      ...(miss ? { confidence: 3, gap: 'Limita la durata dei permessi' } : {}),
    })
  }
  review(8, 'explain', 'Perché limitare gli accessi?')
  review(8, 'apply', 'Come autorizzi una consulente per un giorno?')
  review(1, 'explain', 'Qual è il principio del privilegio minimo?')
  review(1, 'apply', 'Che accesso serve durante il turno?', true)
  return { a, b, exercises, omitted }
}

for (const width of [1440, 375])
  test(
    'statistics reveal delayed misses and launch a skill-specific review at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 1080 })
      const { path, contents } = await prepare(page)
      const enter = page.getByRole('navigation').getByRole('button', { name: 'Statistiche' })
      await enter.click()
      await expect(page.getByText('Dati insufficienti', { exact: true })).toBeVisible()
      const { workspace, book, rev } = await state(page)
      const { a, b, exercises, omitted } = addHistory(book, path, contents)
      await save(page, workspace, rev)
      const calls: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/api/path')) calls.push(req.postDataJSON().action)
      })
      await page.reload()
      await expect(enter).toHaveAttribute('aria-current', 'page')
      const period = page.getByLabel('Periodo per risultati e tempi')
      const score = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Cosa ricordi dopo 3 giorni?' }) })
      const value = (label: string) => page.getByText(label, { exact: true }).locator('..').locator('dd')
      await expect(period).toHaveValue('30')
      await expect(score.getByText('3 / 4', { exact: true })).toBeVisible()
      await expect(value('Concetti e spiegazione')).toHaveText('2 / 2')
      await expect(value('Applicazione')).toHaveText('1 / 2')
      await expect(score).toContainText('1 con aiuti · 1 ripetizione o nuovo tentativo')
      await expect(value('Esercizi obbligatori disponibili')).toHaveText('6 / 7')
      await expect(value('Obiettivi affrontati')).toHaveText('2 / 2')
      await expect(value('Obiettivi confermati')).toHaveText('0 / 2')
      await expect(value('Riepiloghi da completare')).toHaveText('2')
      await expect(value('Lettura attiva')).toHaveText('91 min')
      await expect(value('Pause previste')).toHaveText('10 min')
      await expect(value('Ripasso e verifiche rapide')).toHaveText('8 min')
      await expect(page.getByText('50 min · 1 sessione', { exact: true })).toBeVisible()
      await expect(page.getByText('90 min · 1 sessione', { exact: true })).toBeVisible()
      await expect(page.getByText(/1 in scadenza oggi · 1 in ritardo · 1 argomento/)).toBeVisible()
      await expect(page.getByText('Eri molto sicuro · Limita la durata dei permessi')).toBeVisible()
      await expect(page.getByRole('region', { name: 'Prossima lezione' })).toContainText(
        'Limitare i privilegi',
      )
      await score.getByText(/Rivedi le risposte errate o parziali · 1/).click()
      const missed = score.getByRole('article')
      await expect(missed).toContainText('Che accesso serve durante il turno?')
      await expect(missed).toContainText('Lettura permanente')
      await expect(missed).toContainText('Revoca il permesso alla fine del turno.')
      await period.selectOption('7')
      await expect(score.getByText('1 / 2', { exact: true })).toBeVisible()
      await expect(value('Ripasso e verifiche rapide')).toHaveText('4 min')
      await expect(value('Lettura attiva')).toHaveText('—')
      await expect(value('Esercizi obbligatori disponibili')).toHaveText('6 / 7')
      await page.getByText(/Prova personale .*2 \/ 10/).click()
      await expect(page.getByText('50 min previsti · 38 min trascorsi')).toBeVisible()
      await expect(page.getByText('Prove a distanza · 2 / 2')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await period.selectOption('0')
      await expect(score.getByText('3 / 4', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Storico completo' }).click()
      const history = page.getByRole('dialog')
      await expect(history).toContainText('Legacy measure')
      await history.locator('summary').filter({ hasText: 'incorrect' }).click()
      await expect(history.getByText('Lettura permanente')).toBeVisible()
      await page.keyboard.press('Escape')
      await page.reload()
      await expect(score.getByText('3 / 4', { exact: true })).toBeVisible()
      await page
        .getByRole('group', { name: 'Durata indicativa del ripasso' })
        .getByRole('button', { name: '10 min' })
        .click()
      const [topic, skill, label] =
        width === 375
          ? ([b, 'explain', 'Concetti e spiegazione'] as const)
          : ([a, 'apply', 'Applicazione'] as const)
      await page
        .getByRole('button', {
          name: 'Ripassa ' + topic.objectives[0].title + ' · ' + label + ' · 10 min',
          exact: true,
        })
        .click()
      await expect(page.getByRole('button', { name: 'Interrompi il ripasso' })).toBeVisible()
      await expect.poll(async () => (await state(page)).book.place?.minutes).toBe(10)
      const place = (await state(page)).book.place!
      expect(place.kind).toBe('review')
      expect(place.deadline).toBeUndefined()
      expect(place.exercises.length).toBeGreaterThan(0)
      for (const id of place.exercises)
        expect(exercises.find((e) => e.id === id)).toMatchObject({
          objectiveId: topic.objectives[0].id,
          skill,
        })
      await page.reload()
      await expect(page.getByRole('button', { name: 'Interrompi il ripasso' })).toBeVisible()
      expect((await state(page)).book.place?.plan).toEqual(place.plan)
      for (const _ of place.exercises)
        await page.getByRole('button', { name: /^Salta( e termina)?$/ }).click()
      await expect.poll(async () => (await state(page)).book.place).toBeUndefined()
      await enter.click()
      await page
        .getByRole('region', { name: 'Prossima lezione' })
        .getByRole('button', { name: 'Completa 1 esercizio' })
        .click()
      await expect
        .poll(async () => (await state(page)).book.place?.plan?.map((s) => s.exerciseId))
        .toEqual([omitted.id])
      expect(calls).toEqual([])
    },
  )
