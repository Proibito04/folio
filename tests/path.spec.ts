import { completeGroup } from './grouped-choices'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { PDFDocument, rgb } from 'pdf-lib'
import type { Notebook, Workspace } from '../lib/types'

test.use({ baseURL: 'http://127.0.0.1:3179' })

async function open(page: Page, prefix = 'Security') {
  const name = prefix + ' ' + randomUUID().slice(0, 8)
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
  if (prefix === 'Illustrated') {
    const sheet = pdf.getPage(1)
    const ink = rgb(0.08, 0.32, 0.27)
    sheet.drawRectangle({ x: 40, y: 65, width: 96, height: 65, color: ink })
    sheet.drawText('Marta', { x: 68, y: 93, size: 14, color: rgb(1, 1, 1) })
    sheet.drawRectangle({ x: 264, y: 65, width: 96, height: 65, color: rgb(0.86, 0.94, 0.92) })
    sheet.drawText('Report', { x: 291, y: 93, size: 14, color: ink })
    sheet.drawText('Sola lettura', { x: 172, y: 104, size: 11, color: ink })
    sheet.drawLine({ start: { x: 136, y: 94 }, end: { x: 258, y: 94 }, color: ink, thickness: 1.5 })
    for (const y of [89, 99])
      sheet.drawLine({ start: { x: 252, y }, end: { x: 259, y: 94 }, color: ink, thickness: 1.5 })
  }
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

async function prepareLesson(page: Page, prefix?: string) {
  const name = await open(page, prefix)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Genera il modulo' }).click()
  await expect(page.getByRole('button', { name: 'Studia Limitare i privilegi' })).toBeVisible()
  return name
}

async function pdfText(download: Download) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await getDocument({ data: new Uint8Array(await readFile(await download.path())) }).promise
  let text = ''
  for (let i = 1; i <= pdf.numPages; i++) {
    const { items } = await (await pdf.getPage(i)).getTextContent()
    text += items.map((item) => ('str' in item ? item.str + (item.hasEOL ? ' ' : '') : '')).join('') + ' '
  }
  const outline = ((await pdf.getOutline()) ?? []).map((entry) => entry.title)
  return { text: text.replace(/\s+/g, ' '), outline }
}

test('ready lessons download as a PDF with figures, optional exercises and their solutions', async ({
  page,
}) => {
  // Each download starts another browser on the server.
  test.slow()
  await page.setViewportSize({ width: 375, height: 812 })
  await prepareLesson(page, 'Illustrated')
  const before = await course(page)
  await page.getByRole('button', { name: 'Scarica il PDF di Principi di sicurezza' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scarica in PDF' })
  await expect(dialog.getByRole('checkbox', { name: 'Principi di sicurezza' })).toBeChecked()
  const save = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Scarica', exact: true }).click(),
    ])
    await expect(dialog.getByRole('status')).toHaveText('PDF scaricato.')
    expect(file.suggestedFilename()).toBe('Principi di sicurezza.pdf')
    return pdfText(file)
  }
  const complete = await save()
  for (const text of [
    'Limitare i privilegi',
    'Difendere a strati',
    'Il permesso di Marta',
    'slides.pdf · p. 2',
  ])
    expect(complete.text).toContain(text)
  expect(complete.text.indexOf('Vai alle soluzioni')).toBeGreaterThan(0)
  // The key only appears after every question.
  expect(complete.text.indexOf('Risposta corretta')).toBeGreaterThan(
    complete.text.lastIndexOf('Vai alle soluzioni'),
  )
  expect(complete.outline).toEqual(expect.arrayContaining(['Limitare i privilegi', 'Soluzioni']))
  await dialog.getByRole('checkbox', { name: 'Includi esercizi' }).uncheck()
  const theory = await save()
  expect(theory.text).toContain('Il permesso di Marta')
  expect(theory.text).not.toContain('Esercizio 1')
  expect(theory.outline).not.toContain('Soluzioni')
  // Reading on paper is not evidence of study.
  expect(await course(page)).toEqual(before)

  // The printed figure shows the same crop as the lesson: 990 × 371 of the page.
  const { path } = await (await page.request.get('/api/path?book=' + before.id)).json()
  await page.goto('/print?' + new URLSearchParams({ book: before.id, module: path.modules[0].id }))
  await expect(page).toHaveTitle('Principi di sicurezza')
  const crop = await page.locator('figure img').first().boundingBox()
  expect(crop!.width / crop!.height).toBeCloseTo(990 / 371, 1)
})

test('a lesson embeds the cited PDF crop, links to the original and keeps its caption if the image is unavailable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await prepareLesson(page, 'Illustrated')
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  const figure = page.locator('figure').filter({ hasText: 'Il permesso di Marta' })
  const crop = figure.locator('canvas')
  await expect(crop).toBeVisible()
  await expect(figure.locator('figcaption strong')).toHaveText(['Il permesso di Marta', 'sola lettura'])
  const pixels = await crop.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!
    return {
      width: el.width,
      height: el.height,
      fits: el.getBoundingClientRect().right <= innerWidth,
      left: ctx.getImageData(100, 160, 1, 1).data[0],
      right: ctx.getImageData(870, 160, 1, 1).data[0],
    }
  })
  // The page is 1100 × 825. Only the diagram in the bottom half should be shown.
  expect(pixels).toMatchObject({ width: 990, height: 371, fits: true })
  expect(pixels.left).toBeLessThan(50)
  expect(pixels.right).toBeGreaterThan(180)
  const source = figure.getByRole('button', { name: 'Apri slides.pdf a pagina 2' })
  await source.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'slides.pdf' })
  await expect(dialog.getByLabel('Source page', { exact: true })).toHaveValue('2')
  await dialog.getByRole('button', { name: 'Close dialog' }).click()

  await page.route('**/api/path/image?*', (route) => route.fulfill({ status: 404 }))
  await page.reload()
  await expect(figure.getByText('Anteprima non disponibile')).toBeVisible()
  await expect(figure).toContainText('Marta può consultarlo senza modificarlo.')
  await expect(source).toBeEnabled()
  await figure.locator('figcaption p strong').evaluate((element) => {
    document.getSelection()!.selectAllChildren(element)
  })
  await page.getByRole('button', { name: 'Evidenzia', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Evidenzia' }).locator('blockquote')).toHaveText(
    'sola lettura',
  )
})

for (const width of [375, 1280])
  test(
    'a wrong choice shows its key below the question, and gap solutions stay keyboard accessible at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await prepareLesson(page)
      await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
      const wrong = page.getByRole('button', { name: /Accesso amministratore/ })
      const right = page.getByRole('button', { name: /Sola lettura sul report/ })
      const letter = (await right.innerText())[0]
      const correction = page.getByRole('group', { name: 'Correzione', exact: true })
      await wrong.click()
      await expect(correction).toHaveCount(0)
      await expect(page.getByText('È il minimo necessario.')).toHaveCount(0)
      await page.getByRole('button', { name: 'Correggi' }).click()
      await expect(correction).toContainText('Risposta corretta')
      await expect(correction).toContainText(letter + '. Sola lettura sul report')
      await expect(correction).toContainText('È il minimo necessario.')
      await expect(correction).toContainText('Bastano i permessi necessari.')
      expect(await correction.evaluate((el) => el.previousElementSibling?.textContent)).toBe(
        'Quale scelta segue il least privilege?',
      )
      await expect(right).toHaveAttribute('aria-pressed', 'false')
      await expect.poll(async () => (await course(page)).course.attempts.length).toBe(1)
      await page.reload()
      await expect(wrong).toHaveAttribute('aria-pressed', 'true')
      await expect(correction).toContainText(letter + '. Sola lettura sul report')
      await expect(page.getByText('Concedi più di quanto serve.')).toBeVisible()
      await page.getByRole('button', { name: 'Riprova' }).click()
      await expect(correction).toHaveCount(0)
      await expect(page.getByText('È il minimo necessario.')).toHaveCount(0)

      await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
      await page.getByLabel('Spazio 1').fill('other')
      await page.getByRole('button', { name: 'Correggi' }).click()
      await expect(correction).toContainText('Bastano i permessi necessari.')
      const reveal = page.getByRole('button', { name: 'Mostra la soluzione' })
      await reveal.focus()
      const before = await page.evaluate(() => scrollY)
      await reveal.press('Enter')
      const panel = page.getByRole('region', { name: 'Soluzione' })
      await expect(panel).toContainText('privilege')
      await expect(panel).not.toContainText('Bastano i permessi necessari.')
      const toggle = page.getByRole('button', { name: 'Nascondi la soluzione' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const button = (await toggle.boundingBox())!
      expect((await panel.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height - 1)
      expect(await page.evaluate(() => scrollY)).toBe(before)
      await toggle.press('Tab')
      await expect(panel).toBeFocused()
      await page.getByRole('button', { name: 'Riprova' }).click()
      await expect(panel).toHaveCount(0)
      await expect(correction).toHaveCount(0)
    },
  )

test('a wrong justified choice shows the right option before the sample reason', async ({ page }) => {
  await prepareLesson(page)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Salta' }).click()
  const wrong = page.getByRole('button', { name: /Modifica del registro/ })
  await wrong.click()
  await page.getByLabel('La tua risposta').fill('Potrebbe servire una modifica.')
  await page.getByRole('button', { name: 'Correggi' }).click()
  const correction = page.getByRole('group', { name: 'Correzione', exact: true })
  await expect(correction).toContainText(/[A-F]\. Lettura temporanea del registro/)
  await expect(correction).toContainText('È il minimo necessario.')
  await expect(page.getByText('Concedi più di quanto serve.')).toBeVisible()
  await expect(page.getByText('Darei la sola lettura fino a fine giornata.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Mostra la soluzione' }).click()
  await expect(page.getByRole('region', { name: 'Soluzione' })).toContainText('Darei la sola lettura')
  await page.getByRole('button', { name: 'Migliora la risposta' }).click()
  await expect(correction).toHaveCount(0)
  await expect(wrong).toHaveAttribute('aria-pressed', 'true')
})

test('pausing a lesson keeps the current step, help and active time through reload and completion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const now = Date.now()
  await page.clock.install({ time: now })
  await prepareLesson(page)
  await page.clock.pauseAt(now + 60000)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  const exit = page.getByRole('button', { name: 'Salva ed esci' })
  const resume = page.getByRole('button', { name: 'Riprendi lezione' })
  const submit = page.getByRole('button', { name: 'Correggi' })
  const option = page.getByRole('button', { name: /Sola lettura sul report/ })
  await option.click()
  await page.clock.runFor(13000)
  await exit.press('Enter')
  await expect(page.getByText('Lezione in pausa.')).toBeVisible()
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  await expect(page.getByRole('heading', { name: 'Lezione in pausa' })).toBeFocused()
  await expect(submit).toHaveCount(0)
  await expect(resume).toBeEnabled()
  const paused = await course(page)
  expect(paused.place).toMatchObject({ kind: 'study', paused: true, step: 0, seconds: 13 })
  expect(paused.course.attempts).toHaveLength(0)
  expect(paused.studied).toBeUndefined()
  await page.reload()
  await expect(resume).toBeVisible()
  await page.clock.runFor(35000)
  expect(await course(page)).toEqual(paused)
  await resume.press('Space')
  await expect(exit).toBeFocused()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await expect(submit).toBeEnabled()
  await submit.click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await page.getByLabel('Spazio 1').fill('privilege')
  await page.getByRole('button', { name: 'Molto' }).click()
  await page.getByRole('button', { name: 'Suggerimento' }).click()
  await page.clock.runFor(4000)
  await exit.click()
  const continueButton = page.getByRole('button', { name: 'Continua' })
  await expect(continueButton).toBeEnabled()
  const saved = await course(page)
  expect(saved.place).toMatchObject({ id: paused.place!.id, paused: true, step: 1, seconds: 17 })
  expect(saved.course.attempts).toHaveLength(1)
  await page.goBack()
  await expect(resume).toBeVisible()
  await page.goBack()
  await expect(continueButton).toBeVisible()
  await page.goForward()
  await expect(resume).toBeVisible()
  await page.goForward()
  await expect(continueButton).toBeVisible()
  await page.reload()
  await page.clock.runFor(30000)
  await continueButton.click()
  await expect(page.getByLabel('Spazio 1')).toHaveValue('privilege')
  await expect(page.getByRole('button', { name: 'Molto' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Suggerimento' })).toBeDisabled()
  await page.clock.runFor(3000)
  await submit.click()
  await page.getByRole('button', { name: 'Avanti' }).click()
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.getByRole('button', { name: 'Salta e termina' }).click()
  await expect.poll(async () => (await course(page)).place).toBeUndefined()
  const finished = await course(page)
  expect(finished.studied).toBe(20)
  expect(finished.runs?.at(-1)).toMatchObject({ status: 'finished', seconds: 20 })
  expect(finished.course.attempts[0]).toMatchObject({ origin: 'inline', firstSubmission: true })
  expect(finished.completions).toMatchObject([{ id: paused.place!.id, seconds: 20 }])
  expect(finished.course.attempts).toHaveLength(2)
  expect(finished.course.attempts[1]).toMatchObject({
    sessionId: paused.place!.id,
    assisted: true,
    confidence: 3,
    seconds: 7,
  })
})

test('pausing cancels grading and a failed checkpoint can be retried without losing the draft', async ({
  page,
}) => {
  await prepareLesson(page)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  const draft = 'Accesso in sola lettura'
  await page.getByLabel('La tua risposta').fill(draft)
  await expect.poll(async () => (await course(page)).place?.draft).toBe(draft)
  const before = await course(page)
  // Hold the first grade until the player itself cancels the request.
  await page.route('**/api/path', () => {}, { times: 1 })
  const grading = page.waitForRequest('**/api/path')
  await page.getByRole('button', { name: 'Correggi' }).click()
  const pending = await grading
  const cancelled = page.waitForEvent('requestfailed', { predicate: (req) => req === pending })
  await page.route(
    '**/api/state',
    (route) => route.fulfill({ status: 503, json: { error: 'Save unavailable' } }),
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await cancelled
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Save unavailable')
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  const resume = page.getByRole('button', { name: 'Riprendi lezione' })
  await expect(resume).toBeDisabled()
  expect(await course(page)).toEqual(before)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(resume).toBeEnabled()
  const saved = await course(page)
  expect(saved.place).toMatchObject({ id: before.place!.id, paused: true, draft, step: 4 })
  expect(saved.course.attempts).toHaveLength(0)
  await page.reload()
  await resume.click()
  await expect(page.getByLabel('La tua risposta')).toHaveValue(draft)
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Parzialmente corretta')).toBeVisible()
  await expect.poll(async () => (await course(page)).course.attempts.length).toBe(1)
})

test('interrupting a lesson returns to the path and keeps only corrected answers and studied time', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.install()
  await prepareLesson(page)
  const start = page.getByRole('button', { name: /^(Studia|Rifai) Limitare i privilegi/ })
  const interrupt = page.getByRole('button', { name: 'Interrompi la lezione' })
  const answer = page.getByLabel('La tua risposta')
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000)
  await start.click()
  await page.clock.runFor(5000)
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await page.getByLabel('Spazio 1').fill('privilege')
  await page.getByRole('button', { name: 'Correggi' }).click()
  await page.getByRole('button', { name: 'Avanti' }).click()
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await answer.fill('Accesso in sola lettura')
  const oldExercise = page.url()
  // Hold the grade: staying keeps the request, leaving cancels it.
  await page.route('**/api/path', () => {}, { times: 1 })
  const grading = page.waitForRequest('**/api/path')
  await page.getByRole('button', { name: 'Correggi' }).click()
  const pending = await grading
  const confirmation = page.getByRole('dialog', { name: 'Vuoi davvero interrompere la lezione?' })
  await interrupt.click()
  await expect(confirmation).toContainText('La risposta che stai scrivendo andrà persa.')
  await confirmation.getByRole('button', { name: 'No' }).click()
  await expect(confirmation).toBeHidden()
  await expect(answer).toHaveValue('Accesso in sola lettura')
  expect(pending.failure()).toBeNull()
  const cancelled = page.waitForEvent('requestfailed', { predicate: (req) => req === pending })
  await interrupt.click()
  await confirmation.getByRole('button', { name: 'Sì' }).click()
  await cancelled
  await expect(start).toBeVisible()
  await expect(page).toHaveURL(/#percorso$/)
  await page.clock.runFor(60000)
  await expect.poll(async () => (await course(page)).place).toBeUndefined()
  const left = await course(page)
  expect(left.studied).toBe(5)
  expect(left.completions).toBeUndefined()
  expect(left.runs?.at(-1)).toMatchObject({ status: 'interrupted', seconds: 5 })
  expect(left.course.attempts).toHaveLength(1)
  // The closed lesson must not take four extra Back or Forward clicks to get past.
  await page.goBack()
  await expect(page).toHaveURL(/#course$/)
  await page.goForward()
  await expect(page).toHaveURL(/#percorso$/)
  await expect(start).toBeVisible()
  await page.reload()

  // It starts again from the reading. A paused lesson can be interrupted too.
  await start.click()
  await expect(page.getByRole('timer')).toContainText('00:00')
  const reading = page.url()
  await page.goto(oldExercise)
  await expect(page).toHaveURL(reading)
  await expect(page.getByRole('button', { name: 'Passa agli esercizi' })).toBeVisible()
  await page.clock.runFor(3000)
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  await interrupt.click()
  await expect(confirmation.getByRole('button', { name: 'Metti in pausa' })).toHaveCount(0)
  await confirmation.getByRole('button', { name: 'Sì' }).click()
  await expect(start).toBeVisible()
  await expect.poll(async () => (await course(page)).studied).toBe(8)
  expect((await course(page)).place).toBeUndefined()
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await expect(page.getByRole('button', { name: 'Continua' })).toHaveCount(0)
})

test('interrupting asks first: No goes on, the pause can be resumed and its time is left out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.install()
  await prepareLesson(page)
  const start = page.getByRole('button', { name: 'Studia Limitare i privilegi' })
  const interrupt = page.getByRole('button', { name: 'Interrompi la lezione' })
  const confirmation = page.getByRole('dialog', { name: 'Vuoi davvero interrompere la lezione?' })
  const timer = page.getByRole('timer')
  const resume = page.getByRole('button', { name: 'Riprendi lezione' })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000)
  await start.click()
  // The button is the last thing on the page.
  const next = page.getByRole('button', { name: 'Passa agli esercizi' })
  expect((await interrupt.boundingBox())!.y).toBeGreaterThan((await next.boundingBox())!.y)
  await page.clock.runFor(4000)
  await next.click()
  await page.getByLabel('Spazio 1').fill('privilege')

  // No, or closing the question, changes nothing and the lesson goes on.
  await interrupt.click()
  await expect(confirmation.getByRole('button')).toHaveText(['', 'Sì', 'No', 'Metti in pausa'])
  await confirmation.getByRole('button', { name: 'No' }).click()
  await expect(confirmation).toBeHidden()
  await interrupt.click()
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeHidden()
  await expect(page.getByLabel('Spazio 1')).toHaveValue('privilege')
  await page.clock.runFor(3000)
  await expect(timer).toContainText('00:07')

  // Two pauses, one of them through a reload, do not count.
  for (const seconds of [7, 9]) {
    await interrupt.click()
    await confirmation.getByRole('button', { name: 'Metti in pausa' }).click()
    await expect(page.getByRole('heading', { name: 'Lezione in pausa' })).toBeFocused()
    await expect(resume).toBeEnabled()
    const { place, completions, studied } = await course(page)
    expect(place).toMatchObject({ paused: true, step: 1, seconds })
    expect([completions, studied]).toEqual([undefined, undefined])
    await page.clock.runFor(600000)
    if (seconds === 9) await page.reload()
    await resume.click()
    await expect(page.getByLabel('Spazio 1')).toHaveValue('privilege')
    await expect(timer).toContainText('00:0' + seconds)
    await page.clock.runFor(2000)
  }
  const { id } = (await course(page)).place!
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()

  // Arm the fault for the finish request specifically, once the last step has persisted.
  await expect.poll(async () => (await course(page)).place?.step).toBe(4)
  // The completion is saved, but its answer is lost. Trying again must not count it twice.
  await page.route(
    '**/api/state',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Salta e termina' }).dblclick()
  await expect(page.getByText('00:11 di studio')).toBeVisible()
  await page.clock.runFor(60000)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  const finished = await course(page)
  expect(finished.studied).toBe(11)
  expect(finished.place).toBeUndefined()
  const paused = { id, kind: 'study', title: 'Limitare i privilegi', seconds: 11 }
  expect(finished.completions).toMatchObject([paused])

  // The same lesson again, without pauses.
  await page.getByRole('button', { name: 'Torna al percorso' }).click()
  await start.click()
  await page.clock.runFor(6000)
  await next.click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.getByRole('button', { name: 'Salta e termina' }).click()
  await expect.poll(async () => (await course(page)).studied).toBe(17)
  expect((await course(page)).completions).toMatchObject([paused, { kind: 'study', seconds: 6 }])
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await page.getByRole('button', { name: 'Storico delle risposte' }).click()
  const history = page.getByRole('dialog', { name: 'Study history' })
  await history.getByText('Completed lessons').click()
  await expect(history.getByRole('listitem')).toContainText(['00:06 studied', '00:11 studied'])
})

test('guided lesson clock saves the last seconds on exit, step changes and completion', async ({ page }) => {
  await page.clock.install()
  await prepareLesson(page)
  const start = page.getByRole('button', { name: 'Studia Limitare i privilegi' })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000)
  await start.click()
  const timer = page.getByRole('timer')
  await expect(timer).toContainText('00:00')
  await page.clock.runFor(3000)
  await expect(timer).toContainText('00:03')
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await expect.poll(async () => (await course(page)).place?.seconds).toBe(3)
  await page.clock.fastForward(120000)
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(timer).toContainText('00:03')
  await page.clock.fastForward(4000)
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await expect.poll(async () => (await course(page)).place?.seconds).toBe(7)
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.clock.fastForward(2000)
  await page.getByRole('button', { name: 'Salta e termina' }).click()
  await expect(page.getByText('00:09 di studio')).toBeVisible()
  await page.clock.fastForward(60000)
  await expect.poll(async () => (await course(page)).studied).toBe(9)
  expect((await course(page)).place).toBeUndefined()
})

test('a pause freezes the clock through a lost response and one made on another device', async ({ page }) => {
  await page.clock.install()
  await prepareLesson(page)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  const timer = page.getByRole('timer')
  const resume = page.getByRole('button', { name: 'Riprendi lezione' })
  await expect.poll(async () => (await course(page)).place?.seconds).toBe(0)
  await page.clock.fastForward(12000)
  // The server saves the pause, but its answer never arrives.
  await page.route(
    '**/api/state',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await page.getByRole('button', { name: 'Retry' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  await expect(resume).toBeEnabled()
  await expect(page.getByText('00:12 di studio')).toBeVisible()
  await page.clock.fastForward(90000)
  expect((await course(page)).place).toMatchObject({ paused: true, seconds: 12 })
  await resume.click()
  await expect(timer).toContainText('00:12')
  await expect.poll(async () => (await course(page)).place?.paused).toBe(false)

  // Another device pauses at 20 seconds, while this one goes on until its next save.
  const { workspace, rev } = await (await page.request.get('/api/state')).json()
  const place = workspace.books.find((b: Notebook) => b.id === workspace.current).place
  Object.assign(place, { paused: true, seconds: 20 })
  const headers = { origin: new URL(page.url()).origin }
  expect((await page.request.post('/api/state', { data: { workspace, rev }, headers })).ok()).toBe(true)
  await page.clock.fastForward(30000)
  await expect(page.getByText('00:20 di studio')).toBeVisible()
  await page.reload()
  await resume.click()
  await expect(timer).toContainText('00:20')
  await page.clock.fastForward(3000)
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  await expect.poll(async () => (await course(page)).place).toMatchObject({ step: 1, seconds: 23 })
})

test('leaving through the menu while an answer is graded still records the grade', async ({ page }) => {
  await prepareLesson(page)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.getByLabel('La tua risposta').fill('Accesso in sola lettura')
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(
    '**/api/path',
    async (route) => {
      await held
      await route.continue()
    },
    { times: 1 },
  )
  const grading = page.waitForRequest('**/api/path')
  await page.getByRole('button', { name: 'Correggi' }).click()
  await grading
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  release()
  await expect.poll(async () => (await course(page)).course.attempts.length).toBe(1)
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(page.getByText('Parzialmente corretta')).toBeVisible()
})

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
  await expect(page.getByText('Domanda lampo', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('group', { name: /^Quesito / })).toHaveCount(0)
  await page.getByRole('button', { name: /Accesso amministratore/ }).click()
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Non corretta')).toBeVisible()
  await expect(page.getByText('Concedi più di quanto serve.')).toBeVisible()
  await expect(page.getByText('È il minimo necessario.')).toBeVisible()
  const clarification = page.waitForRequest(
    (req) => req.url().endsWith('/api/path') && req.postDataJSON()?.action === 'clarify',
  )
  await page.getByRole('button', { name: 'Fammi un esempio' }).click()
  expect((await clarification).postDataJSON().input.revealed).toBe(true)
  await expect(page.getByRole('log')).toContainText('Pensa a una chiave')
  const question = page.getByLabel('Domanda sulla spiegazione')
  await question.fill('Quando va tolto il permesso?')
  await question.press('Enter')
  await expect(page.getByRole('log')).toContainText('Quando finisce il compito')
  await expect(page.getByText('È il minimo necessario.')).toBeVisible()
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
  await page.getByRole('button', { name: /Accesso al solo file richiesto/ }).click()
  await expect(page.getByRole('group', { name: /^Quesito / })).toHaveCount(10)
  await expect(page.getByText('Puoi scegliere più risposte.', { exact: true })).toHaveCount(5)
  await completeGroup(page, 10)
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByRole('status').filter({ hasText: '10 su 10' })).toBeVisible()
  await page.getByRole('button', { name: 'Avanti' }).click()
  await page.getByRole('button', { name: 'Salta' }).click()

  // The open answer can be written in English, and survives a reload.
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByText('Quali permessi dai a Marta?')).toBeVisible()
  await page.getByLabel('La tua risposta').fill('You must to give read-only access')
  await expect.poll(async () => (await course(page)).place?.draft).toContain('read-only')
  await page.reload()
  await expect(page.getByLabel('La tua risposta')).toHaveValue('You must to give read-only access')
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText('Parzialmente corretta')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Correzione' })).toContainText('Bastano i permessi necessari.')
  await expect(page.getByText('Per quanto tempo servono?')).toBeVisible()
  await expect(page.getByText('Dopo must non si usa to.')).toBeVisible()
  await expect(page.getByText('La tua risposta con le correzioni')).toBeVisible()
  await expect(page.getByText('Limita la durata')).toHaveCount(0)
  await page.getByRole('button', { name: 'Più semplice' }).click()
  await expect(page.getByRole('log')).toContainText('Pensa a una chiave')
  await page.getByRole('button', { name: 'Termina' }).click()
  await expect(page.getByRole('heading', { name: 'Sessione conclusa' })).toBeVisible()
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
  await expect(mistakes.getByText('You must give read-only access', { exact: true })).toBeVisible()
  await mistakes.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await expect(page.getByRole('button', { name: 'Errori di inglese · 1' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Prossima lezione' })).toBeVisible()
  await page.getByRole('button', { name: /^Ripassa/ }).click()
  await expect(page.getByText('Un collega verifica una fattura oggi. Quale permesso scegli?')).toBeVisible()
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await expect(page.getByRole('button', { name: 'Continua' })).toBeEnabled()
  const review = (await course(page)).place!
  expect(review).toMatchObject({ kind: 'review', paused: true, step: 0 })
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(page.getByText('Un collega verifica una fattura oggi. Quale permesso scegli?')).toBeVisible()
  const { exitedAt, ...savedReview } = review
  expect(exitedAt).toBe(review.startedAt) // Fixed wall clock.
  await expect
    .poll(async () => (await course(page)).place)
    .toEqual({
      ...savedReview,
      paused: false,
      elapsedBefore: 0,
    })
  await page.getByRole('button', { name: 'Interrompi il ripasso' }).click()
  await page
    .getByRole('dialog', { name: 'Vuoi davvero interrompere il ripasso?' })
    .getByRole('button', { name: 'Sì' })
    .click()
  await expect(row).toContainText('Da ripassare oggi')
  await expect.poll(async () => (await course(page)).place).toBeUndefined()
})
const assertAttempts = (results: string[]) =>
  expect(results).toEqual(['incorrect', 'correct', 'correct', 'correct', 'partial'])

test('completing a lesson keeps earlier English errors and a due review takes priority', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await prepareLesson(page)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: /Sola lettura sul report/ }).click()
  await page.getByRole('button', { name: 'Correggi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  const submit = page.getByRole('button', { name: 'Correggi' })
  const next = page.getByRole('button', { name: 'Avanti' })
  await page.getByLabel('Spazio 1').fill('privilege')
  await submit.click()
  await next.click()
  await page.getByRole('button', { name: /Accesso al solo file richiesto/ }).click()
  await completeGroup(page, 10)
  await submit.click()
  await next.click()
  await page.getByRole('button', { name: /Lettura temporanea del registro/ }).click()
  await expect(submit).toBeDisabled()
  await page.getByLabel('La tua risposta').fill('Sola lettura per la giornata.')
  await submit.click()
  await expect(page.getByText('Corretta', { exact: true })).toBeVisible()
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

  // Older lessons may lack durations and include unchanged phrases among genuine mistakes.
  const { workspace, rev } = await (await page.request.get('/api/state')).json()
  const legacy: Notebook = workspace.books.find((b: Notebook) => b.id === workspace.current)
  delete legacy.completions
  const english = legacy.course.attempts.map((a) => a.review?.english).find(Boolean)!
  english.corrections.push({
    original: 'read-only access',
    better: 'read-only access',
    why: 'La frase è già corretta.',
  })
  const headers = { origin: new URL(page.url()).origin }
  expect((await page.request.post('/api/state', { data: { workspace, rev }, headers })).ok()).toBe(true)
  await page.reload()
  await expect(complete).toContainText('Completata')
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await page.getByRole('button', { name: 'Storico delle risposte' }).click()
  const history = page.getByRole('dialog', { name: 'Study history' })
  await expect(history).toContainText('6 personal attempts')
  await expect(history.locator('s')).toHaveText(['must to give'])
  await expect(history.getByText('Completed lessons')).toHaveCount(0)
  await history.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()

  await page.clock.setFixedTime(new Date(Date.now() + 86400000))
  await page.reload()
  await expect(page.locator('[data-state="review"]')).toContainText('Completata · Da ripassare oggi')
  await expect(complete).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Errori di inglese · 1' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('several modules are generated together and a waiting one can be taken out', async ({ page }) => {
  await open(page, 'Parallel')
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  for (const title of ['Uno', 'Due', 'Tre'])
    await page
      .getByRole('region', { name: 'Modulo ' + title })
      .getByRole('button', { name: 'Genera il modulo' })
      .click()
  const third = page.getByRole('region', { name: 'Modulo Tre' })
  await expect(page.getByText('Preparo 2 moduli · 1 in coda')).toBeVisible()
  await expect(
    page.getByRole('region', { name: /^Modulo / }).getByRole('button', { name: 'In preparazione…' }),
  ).toHaveCount(2)
  await expect(third.getByRole('button', { name: 'In coda' })).toBeDisabled()
  await third.getByRole('button', { name: 'Togli dalla coda' }).click()
  await expect(third.getByRole('button', { name: 'Genera il modulo' })).toBeEnabled()
  await expect(page.getByRole('button', { name: /^Studia Parte/ })).toHaveCount(2, { timeout: 15000 })
  await expect(third.getByRole('button', { name: 'Genera il modulo' })).toBeEnabled()
})

test('withdrawing permission stops generation but not studying', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Autorizza' }).click()
  await page.getByRole('button', { name: 'Proponi i moduli' }).click()
  await page.getByRole('button', { name: 'Conferma il percorso' }).click()
  await page.getByRole('button', { name: 'Impostazioni IA' }).click()
  const exercises = page.getByRole('group', { name: 'Domande ed esercizi' })
  await exercises.getByLabel('Ragionamento').selectOption('Massimo')
  await expect(exercises.getByLabel('Ragionamento')).toHaveValue('max')
  await exercises.getByLabel('Modello').selectOption('Small')
  // This model has no such level, so the default applies.
  await expect(exercises.getByLabel('Ragionamento')).toHaveValue('')
  await exercises.getByLabel('Ragionamento').selectOption('Medio')
  await expect(exercises.getByLabel('Ragionamento')).toHaveValue('medium')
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

  // The modal blocks the regular pause control while a reply is in flight.
  await page.getByRole('button', { name: 'Give an example' }).click()
  await page.route('**/api/ai', () => {}, { times: 1 })
  const cancelled = page.waitForEvent('requestfailed', { predicate: (req) => req.url().endsWith('/api/ai') })
  await preview.getByRole('button', { name: 'Send to ChatGPT' }).click()
  await preview.getByRole('button', { name: 'Pause session' }).click()
  await cancelled
  await expect(preview).toBeHidden()
  await expect(page.getByRole('button', { name: 'Resume' })).toBeEnabled()
  expect((await course(page)).session).toMatchObject({ paused: true, stage: 'feedback' })
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByText('Correct', { exact: true })).toBeVisible()
})

test('a course can start over from its materials, and a late correction does not undo it', async ({
  page,
}) => {
  const name = await prepareLesson(page)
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

async function prepareEnglishAnswer(page: Page) {
  const name = await prepareLesson(page)
  await page.getByRole('button', { name: 'Studia Limitare i privilegi' }).click()
  await page.getByRole('button', { name: 'Passa agli esercizi' }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Salta' }).click()
  await page.getByRole('button', { name: 'English' }).click()
  return name
}

test('unchanged English keeps its clarity rating and adds no mistakes', async ({ page }) => {
  const name = await prepareEnglishAnswer(page)
  const answer = 'The connection from East to West remains valid.'
  await page.getByLabel('La tua risposta').fill(answer)
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect(page.getByText(/^Il tuo inglese · /)).toBeVisible()
  await expect(page.getByText(/Correzioni salvate/)).toHaveCount(0)
  await expect(page.getByText('La tua risposta con le correzioni')).toHaveCount(0)
  await expect(page.getByText(answer, { exact: true })).toHaveCount(1)
  await expect
    .poll(async () => (await course(page)).course.attempts[0]?.review?.english)
    .toMatchObject({ corrections: [], improved: answer })
  await page.getByRole('button', { name: 'Termina' }).click()
  await page.getByRole('button', { name: 'Torna al percorso' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Errori di inglese/ })).toHaveCount(0)
})

for (const slow of ['grade', 'english'])
  test('independent corrections when ' + slow + ' finishes last', async ({ page }) => {
    await prepareEnglishAnswer(page)
    await page.getByLabel('La tua risposta').fill('You must to give read-only access')
    await expect.poll(async () => (await course(page)).place?.draft).toContain('read-only')
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const ids: string[] = []
    await page.route('**/api/path', async (route) => {
      const { action, attemptId } = route.request().postDataJSON()
      if (action === 'grade' || action === 'english') ids.push(attemptId)
      if (action === slow) await gate
      await route.continue()
    })
    const first = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/path') &&
        r.request().postDataJSON()?.action === (slow === 'grade' ? 'english' : 'grade'),
    )
    await page.getByRole('button', { name: 'Correggi' }).click()
    await first
    await expect.poll(() => ids.length).toBe(2)
    expect(ids[0]).toBeTruthy()
    expect(ids[0]).toBe(ids[1])
    if (slow === 'grade') {
      expect((await course(page)).course.attempts).toHaveLength(0)
      await expect(page.getByRole('button', { name: 'Correggo…' })).toBeDisabled()
    } else {
      await expect(page.getByText('Parzialmente corretta')).toBeVisible()
      await expect(page.getByText('Correzione inglese in corso…')).toBeVisible()
      await page.getByRole('button', { name: 'Termina' }).click()
    }
    release()
    await expect
      .poll(async () => (await course(page)).course.attempts[0]?.review?.english?.clarity)
      .toBe('understandable')
    expect((await course(page)).course.attempts).toMatchObject([
      { id: ids[0], result: 'partial', answer: 'You must to give read-only access' },
    ])
    await page.reload()
    expect((await course(page)).course.attempts).toHaveLength(1)
  })

test('one lecture spans several sessions and can be split and joined on mobile without losing objectives', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page, 'Lecture')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Autorizza').click()
  await button('Proponi i moduli').click()
  await expect(page.getByText('2 moduli · 3 obiettivi · 0 di 3 parti completate')).toBeVisible()
  await button('Conferma il percorso').click()
  const first = page.getByRole('region', { name: 'Modulo Uno · Modulo Due' })
  await first.getByRole('button', { name: 'Genera il modulo' }).click()
  await expect(button('Studia Parte Due')).toBeVisible()
  await expect(first.getByRole('button', { name: /Modulo intero/ })).toBeVisible()
  const before = await course(page)
  expect(before.course.objectives).toHaveLength(3)
  await button('Modifica').click()
  await page.getByLabel('Lezione del modulo 2').fill('Reti avanzate')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await button('Salva').click()
  await expect(page.getByText(/2 lezioni · 2 moduli/)).toBeVisible()
  await button('Modifica').click()
  await button('Unisci alla lezione precedente').click()
  await button('Salva').click()
  await expect(page.getByText(/1 lezione · 2 moduli/)).toBeVisible()
  await expect.poll(async () => (await course(page)).course.objectives).toEqual(before.course.objectives)
  await page.reload()
  await expect(button('Studia Parte Due')).toBeVisible()
  await page.getByRole('navigation').getByRole('button', { name: 'Course' }).click()
  const lecture = page.locator('details.chapterGroup').filter({ hasText: 'Lezione sulle reti' })
  await expect(lecture).toHaveCount(1)
  await expect(lecture).toContainText('0 of 3 tried')
  await expect(lecture.locator('.objective')).toHaveCount(3)
  await expect(lecture.locator('h4')).toHaveText(['Modulo Uno · Modulo Due', 'Modulo Tre'])
})
test('exam priorities preview a paste, apply selected edits to the draft, generate and stay editable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Autorizza').click()
  await button('Proponi i moduli').click()
  const priorities = button('Priorità d’esame')
  await priorities.click()
  const paste = page.getByLabel('Indicazioni di studio')
  await paste.fill('2 Least privilege 10/10\n3 Defense in depth 5/10\nAltro 8/10')
  await button('Vedi proposta').click()
  const review = page.getByRole('dialog', { name: 'Controlla le priorità' })
  const first = review.getByRole('group', { name: 'Least privilege' })
  const second = review.getByRole('group', { name: 'Defense in depth' })
  await expect(first.getByLabel('Importanza')).toHaveValue('10')
  await expect(first.getByLabel('Profondità')).toHaveValue('advanced')
  await expect(second.getByLabel('Profondità')).toHaveValue('concept')
  await expect(review).toContainText('Indicazioni senza corrispondenza · 1')
  expect(await review.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0)
  expect((await course(page)).course.scopes).toBeUndefined()
  await first.getByLabel('Importanza').selectOption('7')
  await expect(first.getByLabel('Profondità')).toHaveValue('exam')
  await first.getByLabel('Profondità').selectOption('advanced')
  await second.getByRole('checkbox').uncheck()
  await button('Approva · 1').click()
  await expect(button('Profondità Least privilege · Approfondito · Importanza 7/10')).toBeVisible()
  await expect(button('Profondità Defense in depth · Da esame')).toBeVisible()
  await expect(button('Genera il modulo')).toHaveCount(0)
  await button('Conferma il percorso').click()
  await button('Genera il modulo').click()
  await expect(button('Studia Limitare i privilegi')).toBeVisible()
  const book = await course(page)
  const { contents } = await (await page.request.get('/api/path?book=' + book.id)).json()
  const id = book.course.objectives[0].id
  expect(book.course.scopes?.importance).toEqual({ [id]: 7 })
  expect(JSON.stringify(book)).not.toContain('Altro 8/10')
  expect(Object.values(contents)).toContainEqual(
    expect.objectContaining({
      exercises: expect.arrayContaining([expect.objectContaining({ objectiveId: id, depth: 'advanced' })]),
    }),
  )
  await page.reload()
  await button('Profondità Least privilege · Approfondito · Importanza 7/10').click()
  const depth = page.getByRole('dialog', { name: 'Profondità' })
  await depth.getByLabel('Importanza all’esame').selectOption('4')
  await expect(depth.getByLabel('Livello')).toHaveValue('concept')
  await depth.getByRole('button', { name: 'Applica' }).click()
  await expect.poll(async () => (await course(page)).course.scopes?.importance?.[id]).toBe(4)
  await button('Annulla').click()
  await expect.poll(async () => (await course(page)).course.scopes?.importance?.[id]).toBe(7)
  await expect(button('Profondità Least privilege · Approfondito · Importanza 7/10')).toBeVisible()
})

test('exam priorities support optional interpretation and direct import of past exams', async ({ page }) => {
  await open(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Autorizza').click()
  await button('Proponi i moduli').click()
  await button('Conferma il percorso').click()
  await button('Priorità d’esame').click()
  await page
    .getByLabel('Indicazioni di studio')
    .fill('Per la prova devo saper limitare i permessi al minimo indispensabile.')
  await page.getByLabel('Interpreta con ChatGPT').check()
  await button('Vedi proposta').click()
  const review = page.getByRole('dialog', { name: 'Controlla le priorità' })
  await expect(review).toContainText('IA · «limitare i permessi al minimo indispensabile»')
  await expect(review.getByLabel('Importanza')).toHaveValue('9')
  await button('Annulla').click()
  expect((await course(page)).course.scopes).toBeUndefined()
  await button('Priorità d’esame').click()
  await button('Esami caricati').click()
  await expect(button('Vedi proposta')).toBeDisabled()
  await button('Carica appelli').click()
  const add = page.getByRole('dialog', { name: 'Carica appelli' })
  await add
    .getByLabel('Oppure incolla il testo dell’appello')
    .fill('1. Spiegare Least privilege.\n2. Spiegare Defense in depth.')
  await add.getByLabel('Nome dell’appello').fill('Gennaio')
  await add.getByLabel('Identificativo univoco').fill('gennaio-2026')
  await button('Salva appelli').click()
  await expect(page.getByText('1 appello disponibile')).toBeVisible()
  await button('Vedi proposta').click()
  await expect(review).toContainText('1 su 1 appello · Gennaio')
  await button('Approva · 2').click()
  await expect
    .poll(async () => Object.values((await course(page)).course.scopes?.importance ?? {}))
    .toEqual([10, 10])
  await button('Annulla').click()
  await expect.poll(async () => (await course(page)).course.scopes?.importance).toBeUndefined()
  await expect(button('Profondità Least privilege · Da esame')).toBeVisible()
  await expect(button('Profondità Defense in depth · Da esame')).toBeVisible()
})
