import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import type { Workspace } from '../lib/types'

test.use({ baseURL: 'http://127.0.0.1:3179' })

async function open(page: Page) {
  const name = 'Security ' + randomUUID().slice(0, 8)
  await page.goto('/')
  await page.locator('header').getByRole('button', { expanded: false }).click()
  await page.getByRole('button', { name: 'New course' }).click()
  const form = page.getByRole('dialog', { name: 'New course' })
  await form.getByLabel('Course name').fill(name)
  await form.getByRole('button', { name: 'Create course' }).click()
  await page.getByRole('button', { name: 'Add source' }).click()
  const pdf = await PDFDocument.create()
  for (const line of [
    'Copyright notice for this set of slides',
    'Least privilege is the minimum set of permissions',
    'Defense in depth is the use of several layers',
  ])
    pdf.addPage([400, 300]).drawText(line, { x: 20, y: 200, size: 12 })
  const add = page.getByRole('dialog', { name: 'Add material' })
  await add
    .locator('input[type=file]')
    .setInputFiles({ name: 'slides.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  await add.getByRole('button', { name: /^Add/ }).click()
  await expect(add).toBeHidden()
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  return name
}
async function course(page: Page) {
  const { workspace }: { workspace: Workspace } = await (await page.request.get('/api/state')).json()
  return workspace.books.find((b) => b.id === workspace.current)!
}

test('from slides to an approved path, a lesson, corrected exercises and a review', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await expect(page.getByText('Controlla la proposta')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Genera il modulo' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Modifica' }).click()
  await page.getByLabel('Titolo del modulo 1').fill('Security principles')
  await page.getByRole('button', { name: 'Salva' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Genera il modulo' }).click()
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()

  await expect(page.getByRole('heading', { name: 'Limitare i privilegi' })).toBeVisible()
  await expect(page.getByText('Oltre le slide')).toBeVisible()
  await expect(page.getByRole('img', { name: /Dal compito al permesso/ })).toBeVisible()
  await page.getByRole('button', { name: /Accesso amministratore/ }).click()
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Non corretta')).toBeVisible()
  await expect(page.getByText('Concedi più di quanto serve.')).toBeVisible()
  await expect(page.getByText('È il minimo necessario.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Fammi un esempio' }).click()
  await expect(page.getByRole('log')).toContainText('Pensa a una chiave')
  const question = page.getByLabel('Domanda sulla spiegazione')
  await question.fill('Quando va tolto il permesso?')
  await question.press('Enter')
  await expect(page.getByRole('log')).toContainText('Quando finisce il compito')
  await expect(page.getByText('È il minimo necessario.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Riprova' }).click()
  await page.getByRole('button', { name: /Sola lettura sul report/ }).click()
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
  await expect(page.getByRole('log')).toBeEmpty()

  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await page.getByLabel('Spazio 1').fill('privilege')
  await page.getByRole('button', { name: 'Molto' }).click()
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Avanti' }).click()
  for (const [left, right] of [
    ['Least privilege', 'Permessi minimi'],
    ['Defense in depth', 'Più strati'],
    ['Fail secure', 'Blocco in caso di guasto'],
  ])
    await page.getByLabel(left).selectOption(right)
  await page.getByRole('button', { name: 'Correggi' }).click()
  await page.getByRole('button', { name: 'Avanti' }).click()
  await page.getByRole('button', { name: 'Salta' }).click()

  // The open answer can be written in English, and survives a reload.
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByText('Which permissions do you give Marta?')).toBeVisible()
  await page.getByLabel('La tua risposta').fill('You must to give read-only access')
  await expect.poll(async () => (await course(page)).place?.draft).toContain('read-only')
  await page.reload()
  await expect(page.getByLabel('La tua risposta')).toHaveValue('You must to give read-only access')
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Parzialmente corretta')).toBeVisible()
  await expect(page.getByText('Per quanto tempo servono?')).toBeVisible()
  await expect(page.getByText('Dopo must non si usa to.')).toBeVisible()
  await expect(page.getByText('Limita la durata')).toHaveCount(0)
  await page.getByRole('button', { name: 'Più semplice' }).click()
  await expect(page.getByRole('log')).toContainText('Pensa a una chiave')
  await page.getByRole('button', { name: 'Termina' }).click()
  await expect(page.getByRole('heading', { name: 'Sessione completata' })).toBeVisible()
  await expect(page.getByText('Durata limitata dei permessi')).toBeVisible()
  await page.getByRole('button', { name: 'Torna al percorso' }).click()
  await expect(page.getByText('3 di 4 esercizi')).toBeVisible()
  const row = page.locator('[data-state="review"]')
  await expect(row).toContainText('Da ripassare domani')
  await expect(row).toHaveCSS('background-color', 'rgb(255, 243, 220)')

  const saved = await course(page)
  assertAttempts(saved.course.attempts.map((a) => a.result))
  expect(saved.place).toBeUndefined()

  // The next day the missed point comes back.
  await page.clock.setFixedTime(new Date(Date.now() + 86400000))
  await page.reload()
  await expect(row).toContainText('Da ripassare oggi')
  await page.getByRole('button', { name: 'Errori di inglese · 1' }).click()
  const mistakes = page.getByRole('dialog', { name: 'Errori di inglese' })
  await expect(mistakes.locator('s')).toHaveText('must to give')
  await expect(mistakes.getByText('must give', { exact: true })).toBeVisible()
  await expect(mistakes.getByText('Dopo must non si usa to.')).toBeVisible()
  await mistakes.getByText('Rivedi la risposta').click()
  await expect(mistakes.getByText('You must to give read-only access')).toBeVisible()
  await expect(mistakes.getByText('She must be given read-only access.')).toBeVisible()
  await mistakes.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await expect(page.getByRole('button', { name: 'Errori di inglese · 1' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Prima il ripasso' })).toBeVisible()
  await page.getByRole('button', { name: /^Ripassa/ }).click()
  await expect(page.getByText('Which permissions do you give Marta?')).toBeVisible()
})
const assertAttempts = (results: string[]) =>
  expect(results).toEqual(['incorrect', 'correct', 'correct', 'correct', 'partial'])

test('completing a lesson keeps earlier English errors and a due review takes priority', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Genera il modulo' }).click()
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  const submit = page.getByRole('button', { name: 'Correggi' })
  const next = page.getByRole('button', { name: 'Avanti' })
  await page.getByLabel('Spazio 1').fill('privilege')
  await submit.click()
  await next.click()
  await page.getByLabel('Least privilege').selectOption('Permessi minimi')
  await page.getByLabel('Defense in depth').selectOption('Più strati')
  await page.getByLabel('Fail secure').selectOption('Blocco in caso di guasto')
  await submit.click()
  await next.click()
  for (const [index, text] of ['Definisci il compito', 'Concedi il permesso'].entries()) {
    const items = page.getByRole('listitem')
    const position = (await items.allTextContents()).findIndex((item) => item.includes(text))
    for (let i = position; i > index; i--) {
      await page.getByRole('button', { name: 'Sposta su: ' + text }).click()
    }
  }
  await submit.click()
  await next.click()
  await page.getByRole('button', { name: 'English' }).click()
  await page.getByLabel('La tua risposta').fill('You must to give read-only access')
  await submit.click()
  await page.getByRole('button', { name: 'Migliora la risposta' }).click()
  await page.getByRole('button', { name: 'Italiano' }).click()
  await page.getByLabel('La tua risposta').fill('Sola lettura fino a fine giornata')
  await submit.click()
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('button', { name: 'Termina' }).click()
  await page.getByRole('button', { name: 'Torna al percorso' }).click()
  const complete = page.locator('[data-state="complete"]')
  await expect(complete).toContainText('Completata')
  await expect(complete).toHaveCSS('background-color', 'rgb(233, 244, 233)')
  await expect(page.getByRole('button', { name: 'Errori di inglese · 1' })).toBeVisible()
  await expect.poll(async () => (await course(page)).place).toBeUndefined()
  await page.clock.setFixedTime(new Date(Date.now() + 86400000))
  await page.reload()
  await expect(page.locator('[data-state="review"]')).toContainText('Completata · Da ripassare oggi')
  await expect(complete).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Errori di inglese · 1' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('withdrawing permission stops generation but not studying', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Impostazioni IA' }).click()
  await page.getByLabel('Domande ed esercizi').selectOption('Small')
  await page.getByRole('button', { name: 'Revoca' }).click()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.getByRole('button', { name: 'Genera il modulo' })).toBeDisabled()
  await page.getByRole('button', { name: 'Autorizza di nuovo' }).click()
  await expect(page.getByRole('button', { name: 'Genera il modulo' })).toBeEnabled()
})

test('standalone study previews a follow-up before sending it', async ({ page }) => {
  await page.goto('/')
  await page.locator('header').getByRole('button', { expanded: false }).click()
  await page.getByRole('button', { name: /Network Security.*Sample course/ }).click()
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.getByLabel('Your answer').fill('Read-only access to the report until the end of the day.')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Give an example' }).click()
  const preview = page.getByRole('dialog', { name: 'Ask about this answer' })
  await expect(preview).toContainText('Read-only access to the report')
  await preview.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('log')).toBeEmpty()
  await page.getByLabel('Question about the explanation').fill('Why just one report?')
  await page.getByRole('button', { name: 'Ask question' }).click()
  await expect(preview).toContainText('Why just one report?')
  await preview.getByRole('button', { name: 'Send to ChatGPT' }).click()
  await expect(page.getByRole('log')).toContainText('Only that report is needed')
  await expect(page.getByLabel('Question about the explanation')).toBeEmpty()
})

test('a course can start over from its materials, and a late correction does not undo it', async ({
  page,
}) => {
  const name = await open(page)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Genera il modulo' }).click()
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.getByLabel('La tua risposta').fill('Accesso in sola lettura')
  // Hold the correction until the course has been restarted.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/path', async (route) => {
    if (route.request().postDataJSON()?.action === 'grade') await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Correggi' }).click()

  page.on('dialog', (dialog) => dialog.accept())
  const settings = async () => {
    await page.locator('header').getByRole('button', { name, expanded: false }).click()
    await page.getByRole('button', { name: 'Course settings' }).click()
  }
  await settings()
  await page.getByRole('button', { name: 'Start course over' }).click()
  await expect(page.getByRole('button', { name: 'Proponi i moduli' })).toBeVisible()
  const graded = page.waitForResponse((r) => r.request().postDataJSON()?.action === 'grade')
  release()
  await graded
  await page.waitForTimeout(500)
  const { course: restarted, place } = await course(page)
  expect([restarted.objectives, restarted.attempts, place]).toEqual([[], [], undefined])
  expect(restarted.sources.map((s) => s.name)).toEqual(['slides.pdf'])

  // The same materials make a new path.
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await expect(page.getByText('Controlla la proposta')).toBeVisible()

  const [{ id }] = restarted.sources
  await settings()
  await page.getByRole('button', { name: 'Delete course' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByText(name)).toHaveCount(0)
  expect((await page.request.get('/api/file?id=' + id)).status()).toBe(404)
  await page.reload()
  await page.locator('header').getByRole('button', { expanded: false }).click()
  await expect(page.getByRole('button', { name: 'New course' })).toBeVisible()
  await expect(page.getByText(name)).toHaveCount(0)
})
