import { completeGroup } from './grouped-choices'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import type { Workspace } from '../lib/types'

test.use({ baseURL: 'http://127.0.0.1:3181' })

const quote = 'Read only'
const line = quote + ' on the first file. ' + quote + ' on the second file.'

async function current(page: Page) {
  const { workspace }: { workspace: Workspace } = await (await page.request.get('/api/state')).json()
  return workspace.books.find((b) => b.id === workspace.current)!
}

async function prepare(page: Page, guided = false) {
  await page.goto('/')
  await page.locator('header').getByRole('button', { expanded: false }).click()
  await page.getByRole('button', { name: 'New course' }).click()
  const form = page.getByRole('dialog', { name: 'New course' })
  await form.getByLabel('Course name').fill('Appunti ' + randomUUID().slice(0, 8))
  await form.getByRole('button', { name: 'Create course' }).click()
  await page.getByRole('button', { name: 'Add source' }).click()
  const add = page.getByRole('dialog', { name: 'Add material' })
  const doc = await PDFDocument.create()
  for (const text of [line, line, guided ? 'Defense in depth is the use of several layers.' : '']) {
    const sheet = doc.addPage([420, 180])
    if (text) sheet.drawText(text, { x: 15, y: 90, size: 12 })
  }
  await add.locator('input[type=file]').setInputFiles({
    name: 'Appunti.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  })
  await add.getByRole('button', { name: 'Add material' }).click()
  await expect(add).toBeHidden()
  await expect.poll(async () => (await current(page)).course.sources[0]?.pages.length).toBe(3)
}

async function source(page: Page, number = 1) {
  await page.getByRole('button', { name: /Appunti\.pdf/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Appunti.pdf' })
  await dialog.getByLabel('Source page', { exact: true }).selectOption(String(number))
  return dialog
}

async function select(page: Page, selector: string, text: string) {
  const locator = page.locator(selector).first()
  await expect(locator).toBeVisible()
  await locator.evaluate((element, quote) => {
    const node = element.firstChild!
    const index = node.textContent!.lastIndexOf(quote)
    const selection = document.getSelection()!
    selection.setBaseAndExtent(node, index, node, index + quote.length)
  }, text)
  await expect(page.getByRole('group', { name: 'Testo selezionato' })).toBeVisible()
}

test('repeated passages in PDF and text keep separate private comments and colours across reload, zoom, theme and edits', async ({
  page,
}) => {
  const ai: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/api\/(selection|ai|path)$/.test(req.url())) ai.push(req.url())
  })
  await prepare(page)
  const dialog = await source(page)
  const editor = page.getByRole('dialog', { name: 'Evidenzia', exact: true })
  const reading = () =>
    page.evaluate(() => Array.from(CSS.highlights.get('folio-blue') ?? []).map((range) => range.toString()))
  await select(page, '[data-passage=pdf] span', quote)
  await page.getByRole('button', { name: 'Evidenzia', exact: true }).click()
  await editor.getByRole('button', { name: 'Azzurro' }).click()
  await editor.getByLabel('Nota privata').fill('Ricorda il secondo file')
  await editor.getByRole('button', { name: 'Salva annotazione' }).click()
  await expect.poll(reading).toEqual([quote, quote])
  expect(
    await dialog
      .locator('[data-passage=pdf] span')
      .first()
      .evaluate((e) => getComputedStyle(e, '::highlight(folio-blue)').backgroundColor),
  ).not.toBe('rgba(0, 0, 0, 0)')
  await dialog.getByRole('button', { name: 'Ingrandisci pagina' }).click()
  await expect(dialog.getByText('125%')).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 375, height: 812 })
  await expect.poll(reading).toEqual([quote, quote])
  expect(
    await dialog
      .locator('[data-passage=pdf] span')
      .first()
      .evaluate((e) => getComputedStyle(e, '::highlight(folio-blue)').backgroundColor),
  ).not.toBe('rgba(0, 0, 0, 0)')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await dialog.getByRole('button', { name: 'Next page' }).click()
  await dialog.getByRole('button', { name: 'Seleziona testo' }).press('Enter')
  const field = page.getByRole('dialog', { name: 'Seleziona testo', exact: true }).getByRole('textbox')
  await field.press('Control+Home')
  for (let i = 0; i < quote.length; i++) await field.press('Shift+ArrowRight')
  await page.getByRole('button', { name: 'Usa selezione' }).press('Enter')
  await page.getByRole('button', { name: 'Evidenzia', exact: true }).press('Enter')
  await expect(editor.getByRole('button', { name: 'Azzurro' })).toHaveAttribute('aria-pressed', 'true')
  await editor.getByRole('button', { name: 'Rosa' }).click()
  await editor.getByLabel('Nota privata').fill('Altra pagina')
  await editor.getByRole('button', { name: 'Salva annotazione' }).click()
  await expect.poll(async () => (await current(page)).course.annotations?.length).toBe(2)
  const { course } = await current(page)
  expect(course.annotations).toMatchObject([
    {
      anchor: { location: { surface: 'pdf', page: 1 }, quote, start: line.lastIndexOf(quote) },
      colour: 'blue',
      note: 'Ricorda il secondo file',
    },
    {
      anchor: { location: { surface: 'source', page: 2 }, quote, start: 0 },
      colour: 'rose',
      note: 'Altra pagina',
    },
  ])
  expect(course.attempts).toEqual([])
  await page.reload()
  await source(page, 2)
  await dialog.getByText('Annotazioni (1)').click()
  await expect(dialog.getByText('Altra pagina')).toBeVisible()
  await dialog.getByRole('button', { name: 'Modifica' }).click()
  const edit = page.getByRole('dialog', { name: 'Modifica annotazione' })
  await edit.getByRole('button', { name: 'Verde' }).click()
  await edit.getByLabel('Nota privata').fill('Rivisto')
  await edit.getByRole('button', { name: 'Salva annotazione' }).click()
  await expect.poll(async () => (await current(page)).course.annotations?.[1]?.note).toBe('Rivisto')
  expect((await current(page)).course.sources).toEqual(course.sources)
  await dialog.getByRole('button', { name: 'Previous page' }).click()
  await expect.poll(reading).toEqual([quote, quote])
  expect(
    await dialog
      .locator('[data-passage=pdf] span')
      .first()
      .evaluate((e) => getComputedStyle(e, '::highlight(folio-blue)').backgroundColor),
  ).not.toBe('rgba(0, 0, 0, 0)')
  await dialog.getByText('Annotazioni (1)').click()
  await dialog.getByRole('button', { name: 'Vai al passaggio' }).click()
  await expect.poll(async () => page.evaluate(() => document.getSelection()?.toString())).toBe(quote)
  await dialog.getByRole('button', { name: 'Annulla selezione' }).click()
  await dialog.getByRole('button', { name: 'Modifica' }).click()
  await edit.getByRole('button', { name: 'Elimina' }).click()
  await edit.getByRole('button', { name: 'Conferma eliminazione' }).click()
  await expect.poll(reading).toEqual([])
  await dialog.getByLabel('Source page', { exact: true }).selectOption('3')
  await expect(dialog.getByText('Questa pagina non ha testo selezionabile.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Nota di pagina' }).click()
  const blank = page.getByRole('dialog', { name: 'Nota di pagina' })
  await blank.getByLabel('Nota privata').fill('Controlla figura')
  await blank.getByRole('button', { name: 'Salva annotazione' }).click()
  await expect
    .poll(async () => (await current(page)).course.annotations?.map((n) => n.note))
    .toEqual(['Rivisto', 'Controlla figura'])
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.reload()
  await page.getByText('Annotazioni (2)').click()
  await page.getByRole('button', { name: 'Vai alla pagina' }).click()
  await expect(dialog.getByLabel('Source page', { exact: true })).toHaveValue('3')
  await dialog.getByText('Annotazioni (1)').click()
  await expect(dialog.getByText('Controlla figura')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Vai alla pagina' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Vai al passaggio' }).click()
  await expect(dialog.getByLabel('Source page', { exact: true })).toHaveValue('2')
  await expect.poll(async () => page.evaluate(() => document.getSelection()?.toString())).toBe(quote)
  expect(ai).toEqual([])
})

test('lesson highlight, hint-only conversation and verified page navigation survive a reload', async ({
  page,
}) => {
  await prepare(page, true)
  const { id } = await current(page)
  const settings = await page.request.post('/api/path', {
    headers: { origin: new URL(page.url()).origin },
    data: { book: id, action: 'settings', models: { selection: 'small' }, efforts: { selection: 'low' } },
  })
  expect(settings.ok()).toBe(true)
  await page.getByRole('navigation').getByRole('button', { name: 'Percorso' }).click()
  for (const name of [
    'Autorizza',
    'Proponi i moduli',
    'Conferma il percorso',
    'Genera il modulo',
    'Studia Limitare i privilegi',
  ])
    await page.getByRole('button', { name, exact: true }).click()
  const paragraph = '[data-passage="0"] p strong'
  await select(page, paragraph, 'privilege')
  await page.getByRole('button', { name: 'Evidenzia', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Evidenzia' })
  await editor.getByLabel('Nota privata').fill('Appunto locale')
  await editor.getByRole('button', { name: 'Salva annotazione' }).click()
  await expect.poll(async () => (await current(page)).course.annotations?.[0]?.note).toBe('Appunto locale')
  await page.reload()
  await expect(page.locator(paragraph)).toBeVisible()
  await expect
    .poll(async () =>
      page.evaluate(() =>
        Array.from(CSS.highlights.get('folio-yellow') ?? []).map((range) => range.toString()),
      ),
    )
    .toEqual(['privilege'])
  await select(page, paragraph, 'privilege')
  const menu = page.getByRole('group', { name: 'Testo selezionato' })
  expect(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.getByRole('button', { name: 'Chiedi', exact: true }).click()
  const chat = page.getByRole('dialog', { name: 'Chiedi sul passaggio' })
  await expect(chat.locator('blockquote')).toHaveText('privilege')
  await expect(chat.getByLabel('Pagina citata dal blocco')).toContainText('Appunti.pdf · p. 2')
  await chat.getByRole('button', { name: 'Più semplice' }).click()
  await expect(chat.getByRole('log')).toContainText('Risposta al testo selezionato · small · privilege')
  await expect(chat.getByText('Indizio registrato come aiuto.')).toBeVisible()
  await chat.getByLabel('Domanda sul passaggio').fill('Perché?')
  const sent = page.waitForRequest('**/api/selection')
  await chat.getByRole('button', { name: 'Invia domanda' }).click()
  const body = (await sent).postDataJSON()
  expect(body.history).toHaveLength(1)
  expect(JSON.stringify(body)).not.toContain('Appunto locale')
  await expect(chat.getByRole('log')).toContainText('Perché?')
  await chat.getByRole('button', { name: 'Appunti.pdf · p. 2' }).click()
  const dialog = page.getByRole('dialog', { name: 'Appunti.pdf' })
  await expect(dialog.getByLabel('Source page', { exact: true })).toHaveValue('2')
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: /Sola lettura sul report/ }).click()
  await completeGroup(page, 3)
  await page.getByRole('button', { name: 'Correggi' }).click()
  await expect.poll(async () => (await current(page)).course.attempts[0]?.assisted).toBe(true)
  // After submitting the original inline check a new variant can be proposed, then approved separately.
  const snapshot = async () => {
    const data: { contents: import('../lib/path').Contents } = await (
      await page.request.get('/api/path?book=' + id)
    ).json()
    return Object.values(data.contents)
      .flatMap((c) => c.exercises)
      .filter((e) => e.previewed)
  }
  await select(page, paragraph, 'privilege')
  await page.getByRole('button', { name: 'Chiedi', exact: true }).click()
  await chat.getByText('Interrogami su questo · sperimentale').click()
  const propose = async () => {
    const response = page.waitForResponse('**/api/selection')
    await chat.getByRole('button', { name: 'Proponi una domanda' }).click()
    return (await (await response).json()).proposal.id
  }
  const rejected = await propose()
  await expect(chat.getByText('Che cosa succede ai permessi al termine del compito?')).toBeVisible()
  for (const [index, stage] of ['Riconosci', 'Confronta', 'Applica'].entries()) {
    const item = chat.getByRole('group', { name: `Quesito ${index + 1} di 3` })
    await expect(item).toContainText(stage)
    await expect(item.getByRole('listitem')).toHaveCount(3)
  }
  await expect(chat.getByText('Il compito è finito.')).toHaveCount(0)
  await chat.getByRole('button', { name: 'Scarta' }).click()
  await expect(chat.getByRole('button', { name: 'Proponi una domanda' })).toBeVisible()
  expect(await propose()).not.toBe(rejected)
  expect(await snapshot()).toHaveLength(0)
  await chat.getByRole('button', { name: 'Approva per il ripasso' }).click()
  await expect(chat.getByText('Domanda salvata per un prossimo ripasso.')).toBeVisible()
  await page.reload()
  expect(await snapshot()).toMatchObject([
    {
      purpose: 'reserve',
      required: false,
      choiceCount: 3,
      followUps: [{ stage: 'compare' }, { stage: 'apply' }],
    },
  ])
  expect((await current(page)).course.attempts).toHaveLength(1)
})
