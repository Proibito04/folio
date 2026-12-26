import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import type { Notebook, SourceKind, Workspace } from '../lib/types'

const first = 'Chlorophyll is a pigment.'
const second = 'Roots are organs that absorb water.'
const third = 'Stems are structures that support leaves.'

// Each test creates its own course through the UI. The test server uses a
// separate SQLite directory and one worker because Folio is a personal app.
async function createCourse(page: Page, examTomorrow = false) {
  await page.goto('/')
  await page.locator('header').getByRole('button', { expanded: false }).click()
  await page.getByRole('button', { name: 'New course' }).click()
  const form = page.getByRole('dialog', { name: 'New course' })
  const name = 'Botany ' + randomUUID().slice(0, 8)
  await form.getByLabel('Course name').fill(name)
  if (examTomorrow) {
    const tomorrow = await page.evaluate(() => {
      const d = new Date()
      d.setDate(d.getDate() + 1)
      return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    })
    await form.getByLabel('Exam date').fill(tomorrow)
  }
  await form.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  return name
}

async function paste(
  page: Page,
  name: string,
  text: string,
  kind: SourceKind = 'notes',
  options: {
    duplicate?: boolean
    heldOut?: boolean
  } = {},
) {
  await page.getByRole('button', { name: 'Add source' }).click()
  const form = page.getByRole('dialog', { name: 'Add material' })
  await form.getByLabel('Material type').selectOption(kind)
  if (kind === 'exam') await form.getByLabel('Unique exam ID').fill(name)
  if (options.heldOut) await form.getByLabel(/Set aside/).check()
  await form.getByLabel('Or paste text').fill(text)
  await form.getByLabel('Material name').fill(name)
  await form.getByRole('button', { name: 'Add material' }).click()
  if (options.duplicate) {
    await expect(form.getByRole('alert')).toContainText('Already imported')
    await form.getByRole('button', { name: 'Close dialog' }).click()
  }
  await expect(form).toBeHidden()
}

async function today(page: Page) {
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
}

test.describe('Time-of-day photos', () => {
  // A fractional offset catches both UTC selection and timers aligned to UTC hours.
  test.use({ timezoneId: 'Asia/Kathmandu' })

  test('Today, sign-in and the course menu follow the local clock without reloading', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-22T05:59:00+05:45') })
    await page.clock.pauseAt(new Date('2026-12-22T05:59:59+05:45'))
    await page.goto('/')
    const settings = page.getByRole('dialog', { name: 'Settings' })
    async function checkPhoto(photo: Locator, period: string) {
      await expect(photo).toHaveAttribute('src', `/hills/${period}.webp`)
      await expect(photo).toBeVisible()
      await photo.evaluate((img: HTMLImageElement) => img.decode())
    }

    for (const [advance, period] of [
      ['', 'night'],
      ['00:00:01', 'morning'],
      ['06:00:00', 'afternoon'],
      ['06:00:00', 'evening'],
      ['04:00:00', 'night'],
    ]) {
      await page.getByRole('button', { name: 'Account settings' }).click()
      await expect(settings.getByRole('button', { name: 'Continue with ChatGPT' })).toBeVisible()
      if (advance) await page.clock.fastForward(advance)
      await checkPhoto(settings.locator('img'), period)
      await settings.getByRole('button', { name: 'Close dialog' }).click()
      await checkPhoto(page.locator('.hero img'), period)
      await page.locator('header').getByRole('button', { expanded: false }).click()
      await checkPhoto(page.locator('.menu > img:first-child'), period)
      await page.keyboard.press('Escape')
    }
  })
})

test.describe('Theme', () => {
  const light = 'rgb(249, 249, 245)'
  const dark = 'rgb(17, 25, 22)'
  const html = (page: Page) => page.locator('html')

  async function choose(page: Page, theme: string) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const button = page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: theme })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('group', { name: 'Theme' }).locator('[aria-pressed=true]')).toHaveCount(1)
    await page.getByRole('button', { name: 'Close dialog' }).click()
  }

  test('the theme follows the system until one is chosen, and the choice survives a reload', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    await expect(html(page)).toHaveCSS('background-color', dark)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(html(page)).toHaveCSS('background-color', light)

    await choose(page, 'Dark')
    await expect(html(page)).toHaveCSS('background-color', dark)
    await expect(html(page)).toHaveCSS('color-scheme', 'dark')
    await page.reload()
    await expect(page.locator('.hero')).toBeVisible()
    await expect(html(page)).toHaveCSS('background-color', dark)

    await page.emulateMedia({ colorScheme: 'dark' })
    await choose(page, 'Light')
    await page.reload()
    await expect(html(page)).toHaveCSS('background-color', light)

    await choose(page, 'System')
    await expect(html(page)).toHaveCSS('background-color', dark)
    expect(await page.evaluate(() => localStorage.getItem('folio-theme'))).toBeNull()
  })

  test('a saved theme is applied before the first paint, without React', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (entry) => entry.type() === 'error' && errors.push(entry.text()))
    await page.addInitScript(() => {
      localStorage.setItem('folio-theme', 'dark')
      // Record the page color at every frame from the very first one.
      const colors: string[] = ((window as unknown as { colors: string[] }).colors = [])
      const record = () => {
        if (document.body) colors.push(getComputedStyle(document.documentElement).backgroundColor)
        requestAnimationFrame(record)
      }
      record()
    })
    // Hold the app's own scripts, so only the inline one can set the theme.
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/*.js', async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.getByText('Opening Folio…')).toBeVisible()
    await expect(html(page)).toHaveCSS('background-color', dark)
    release()
    await expect(page.locator('.hero')).toBeVisible()
    const colors = await page.evaluate(() => (window as unknown as { colors: string[] }).colors)
    expect([...new Set(colors)]).toEqual([dark])
    expect(errors).toEqual([])
  })

  test('a choice reaches other open tabs, and still works when storage is blocked', async ({
    page,
    context,
  }) => {
    const other = await context.newPage()
    await other.goto('/')
    await other.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.goto('/')
    await choose(page, 'Dark')
    await expect(html(other)).toHaveCSS('background-color', dark)
    await expect(other.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    const blocked = await context.newPage()
    await blocked.addInitScript(() =>
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Blocked', 'SecurityError')
        },
      }),
    )
    await blocked.goto('/')
    await expect(html(blocked)).toHaveCSS('background-color', light)
    await choose(blocked, 'Dark')
    await expect(html(blocked)).toHaveCSS('background-color', dark)
  })

  test('dark mode keeps the photo for the time of day', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const [hour, period] of [
      [8, 'morning'],
      [14, 'afternoon'],
      [20, 'evening'],
      [23, 'night'],
    ] as const) {
      await page.clock.setFixedTime(new Date(2026, 11, 22, hour))
      await page.goto('/')
      const photo = page.locator('.hero img')
      await expect(photo).toHaveAttribute('src', `/hills/${period}.webp`)
      await expect(photo).toHaveCSS('filter', 'none')
    }
  })
})

// Confirm the async save has reached SQLite before immediately reloading.
// A timeout alone would flake on slower machines.
async function saved(page: Page, course: string, matches: (book: Notebook) => boolean) {
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/state')
      expect(response.ok()).toBe(true)
      const { workspace }: { workspace: Workspace } = await response.json()
      const book = workspace.books.find((b) => b.id === workspace.current)
      return !!book && book.course.name === course && matches(book)
    })
    .toBe(true)
}

async function startLesson(page: Page, notes = first, minutes = 5) {
  const now = Date.now()
  await page.clock.install({ time: now })
  const name = await createCourse(page)
  await paste(page, 'Plant notes', notes)
  await today(page)
  await page.clock.pauseAt(now + 60000)
  await page.getByRole('button', { name: minutes + ' min', exact: true }).click()
  await page.getByRole('button', { name: 'Start session' }).click()
  await saved(page, name, (b) => b.session?.elapsed === 0)
  const timer = page.getByRole('timer')
  await expect(timer).toHaveText('00:00')
  return { name, timer }
}

test('lesson clock ticks locally, catches up after delays and excludes hidden and paused time', async ({
  page,
}) => {
  const { name, timer } = await startLesson(page)
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/state')) requests.push(r.method())
  })
  await page.clock.runFor(9500)
  await expect(timer).toHaveText('00:09')
  await page.clock.fastForward(20000) // Only one callback gets to run.
  await expect(timer).toHaveText('00:29')
  expect(requests).toEqual([])
  await page.clock.runFor(500)
  await saved(page, name, (b) => b.session?.elapsed === 30)
  expect(requests).toEqual(['POST'])

  const hide = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await page.clock.fastForward(4500)
  await hide(true)
  await saved(page, name, (b) => b.session?.elapsed === 34)
  await page.clock.fastForward(120000)
  await hide(false)
  await page.clock.runFor(500)
  await expect(timer).toHaveText('00:35')
  expect(requests).toEqual(['POST', 'POST'])

  await page.getByRole('button', { name: 'Pause' }).click()
  await saved(page, name, (b) => !!b.session?.paused && b.session.elapsed === 35)
  await page.reload()
  await expect(page.getByText('Session paused')).toBeVisible()
  await page.clock.fastForward(120000)
  await expect(timer).toHaveCount(0)
  await expect(page.getByText('Activity 1 · 00:35 studied')).toBeVisible()
  await page.getByRole('button', { name: 'Resume' }).last().click()
  await page.clock.fastForward(3000)
  await today(page)
  await saved(page, name, (b) => b.session?.elapsed === 38)
  await page.clock.fastForward(60000)
  await page.getByRole('button', { name: 'Resume session' }).click()
  await expect(timer).toHaveText('00:38')
  await page.clock.fastForward(270000)
  await expect(timer).toHaveText('05:08')
  await expect(page.getByText(/Time’s up/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Finish session' }).click()
  await expect(page.getByText(/05:08 studied/)).toBeVisible()
  await saved(page, name, (b) => !b.session && b.studied === 308 && b.course.attempts[0]?.seconds === 308)
})

test('exceeding the study estimate leaves the next activity available', async ({ page }) => {
  const { name, timer } = await startLesson(page, [first, second].join('\n\n'), 15)
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.clock.fastForward(16 * 60000)
  await expect(timer).toHaveText('16:00')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Next activity' }).click()
  await expect(page.getByText(/Activity 2 of 2/)).toBeVisible()
  await saved(page, name, (b) => b.session?.index === 1 && b.session.stepStarted === 960)
})

test('a lost clock acknowledgement does not roll back an edit made during the save', async ({ page }) => {
  const { name, timer } = await startLesson(page)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(
    '**/api/state',
    async (route) => {
      await route.fetch()
      await held
      await route.abort()
    },
    { times: 1 },
  )
  await page.clock.fastForward(30000)
  await saved(page, name, (b) => b.session?.elapsed === 30)
  await page.clock.fastForward(5000)
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('my draft')
  release()
  await page.getByRole('button', { name: 'Retry' }).click()
  await saved(page, name, (b) => b.session?.elapsed === 35 && b.session.answer === 'my draft')
  await expect(timer).toHaveText('00:35')
})

test('lesson clock recovers through a failed reload save and reconciles a newer server revision', async ({
  page,
}) => {
  const { name, timer } = await startLesson(page)
  let failing = true
  const alert = page.getByRole('main').getByRole('alert')
  await page.route('**/api/state', (route) =>
    failing && route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: 'Save unavailable' } })
      : route.continue(),
  )
  await page.clock.fastForward(30000)
  await expect(alert).toContainText('Save unavailable')
  await page.clock.fastForward(7000)
  await expect(timer).toHaveText('00:37')
  // Dispatch before navigation so the route can also intercept the last keepalive request.
  const failed = page.waitForResponse((r) => r.url().endsWith('/api/state') && r.status() === 503)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await failed
  await saved(page, name, (b) => b.session?.elapsed === 0)
  await page.reload()
  await expect(timer).toHaveText('00:37')
  await expect(alert).toContainText('Save unavailable')
  failing = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await saved(page, name, (b) => b.session?.elapsed === 37)
  await expect(alert).toHaveCount(0)

  // Another device advanced this lesson, paused it and eventually ended it.
  async function change(edit: (book: Notebook) => void) {
    const { workspace, rev }: { workspace: Workspace; rev: number } = await (
      await page.request.get('/api/state')
    ).json()
    edit(workspace.books.find((b) => b.id === workspace.current)!)
    const response = await page.request.post('/api/state', {
      data: { workspace, rev },
      headers: { origin: new URL(page.url()).origin },
    })
    expect(response.ok()).toBe(true)
  }
  await change((b) => {
    b.session!.elapsed = 88
    b.session!.stage = 'question'
    b.session!.answer = 'remote draft'
  })
  await page.clock.fastForward(30000)
  await expect(timer).toHaveText('01:28')
  await expect(page.getByLabel('Your answer')).toHaveValue('remote draft')
  await change((b) => {
    b.session!.paused = true
    b.session!.elapsed = 90
  })
  await page.clock.fastForward(30000)
  await expect(page.getByText('Session paused')).toBeVisible()
  await page.clock.fastForward(60000)
  await expect(page.getByText('Activity 1 · 01:30 studied')).toBeVisible()
  await page.getByRole('button', { name: 'Resume' }).last().click()
  await expect(timer).toHaveText('01:30')
  await saved(page, name, (b) => !b.session?.paused && b.session?.elapsed === 90)
  await change((b) => {
    delete b.session
  })
  await page.clock.fastForward(30000)
  await expect(timer).toHaveCount(0)
  await page.clock.fastForward(60000)
  await saved(page, name, (b) => !b.session)
})

test('pasted material becomes a complete session and the answer survives a reload', async ({ page }) => {
  const name = await createCourse(page)
  await paste(page, 'Plant notes', first)
  await page.getByRole('button', { name: /^Explain Chlorophyll/ }).click()
  await page.getByRole('button', { name: /Plant notes.*¶ 1/ }).click()
  const source = page.getByRole('dialog', { name: 'Plant notes' })
  await expect(source.getByText(first, { exact: true })).toBeVisible()
  await source.getByRole('button', { name: 'Close dialog' }).click()

  await today(page)
  await page.getByRole('button', { name: '5 min', exact: true }).click()
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByText('Worked example')).toBeVisible()
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await expect(page.getByText('Correct', { exact: true })).toBeVisible()
  await expect(page.getByText(/Next review on/)).toBeVisible()
  await page.getByText('Review the explanation and example').click()
  await expect(page.locator('details').getByText(first, { exact: true })).toBeVisible()
  await expect(page.getByLabel('Question about the explanation')).toHaveCount(0)
  await page.getByRole('button', { name: 'Finish session' }).click()
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  await saved(page, name, (b) => !b.session && b.course.attempts.length === 1)

  await page.reload()
  await today(page)
  await page.getByRole('button', { name: 'Study history' }).click()
  const history = page.getByRole('dialog', { name: 'Study history' })
  await expect(history.getByText(/0 topics still uncovered/)).toBeVisible()
  await history.locator('summary').filter({ hasText: 'Explain Chlorophyll' }).click()
  await expect(history.getByText('pigment', { exact: true })).toBeVisible()
  await expect(history.getByText('Local feedback')).toBeVisible()
})

test('standalone theory reopens the lesson without resetting the answer', async ({ page }) => {
  const { name } = await startLesson(page)
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.getByRole('button', { name: 'Show theory' }).click()
  const theory = page.getByRole('dialog', { name: 'Theory' })
  await expect(theory.getByText(first, { exact: true })).toBeVisible()
  await expect(theory.getByText('Worked example')).toBeVisible()
  await theory.getByRole('button', { name: 'Back to question' }).click()
  await expect(page.getByLabel('Your answer')).toHaveValue('pigment')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await expect(page.getByText('Try again without help next session.')).toBeVisible()
  await saved(page, name, (b) => !!b.course.attempts[0]?.assisted)
})

test('an unfinished question resumes with the draft and hint, then offers a new variation', async ({
  page,
}) => {
  const name = await createCourse(page)
  await paste(page, 'Week one', [first, second].join('\n\n'))
  await today(page)
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.getByRole('button', { name: 'I already know this' }).click()
  const question = await page.getByRole('heading', { level: 3 }).innerText()
  await page.getByRole('button', { name: 'Show hint' }).click()
  await page.getByLabel('Your answer').fill('mineral')
  await saved(page, name, (b) => b.session?.answer === 'mineral' && b.session.hint)
  await page.reload()
  await expect(page.getByLabel('Your answer')).toHaveValue('mineral')
  await expect(page.getByRole('button', { name: 'Show hint' })).toBeDisabled()
  await page.getByRole('button', { name: 'Check answer' }).click()
  await expect(page.getByText('Not quite', { exact: true })).toBeVisible()
  await expect(page.locator('h3.question + p')).toHaveText(first)
  await page.getByText('Review the example', { exact: true }).click()
  await expect(page.locator('details[open] .prose')).toBeVisible()
  await page.getByRole('button', { name: 'Try a variation' }).click()
  await expect(page.getByText(first, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 3 })).not.toHaveText(question)
  await expect(page.getByLabel('Your answer')).toBeEmpty()
  await page.getByRole('button', { name: 'Start from scratch' }).click()
  await expect(page.getByText('Worked example')).toBeVisible()
  await page.getByRole('button', { name: 'Save and exit' }).click()
  await saved(page, name, (b) => b.session?.stage === 'learn' && b.course.attempts[0]?.assisted)
})

test('standalone pause freezes an unfinished answer and Today resumes the same activity', async ({
  page,
}) => {
  const now = Date.now()
  await page.clock.install({ time: now })
  const name = await createCourse(page)
  await paste(page, 'Week one', first)
  await today(page)
  await page.clock.pauseAt(now + 60000)
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByRole('button', { name: 'Show hint' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.clock.runFor(3000)
  await page.getByRole('button', { name: 'Pause' }).press('Space')
  await expect(page.getByRole('heading', { name: 'Session paused' })).toBeFocused()
  await expect(page.getByLabel('Your answer')).toHaveCount(0)
  await saved(page, name, (b) => !!b.session?.paused && b.session.elapsed === 3 && !b.studied)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Session paused' })).toBeVisible()
  await page.clock.runFor(30000)
  await page.getByRole('button', { name: 'Save and exit' }).click()
  await page.getByRole('button', { name: 'Resume session' }).click()
  await expect(page.getByLabel('Your answer')).toHaveValue('pigment')
  await expect(page.getByRole('button', { name: 'Show hint' })).toBeDisabled()
  await saved(page, name, (b) => b.session?.paused === false && b.session.elapsed === 3)
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Finish session' }).click()
  await saved(page, name, (b) => !b.session && b.studied === 3 && b.course.attempts.length === 1)
  await saved(
    page,
    name,
    (b) =>
      b.completions?.length === 1 &&
      b.completions[0].kind === 'session' &&
      b.completions[0].seconds === 3 &&
      b.completions[0].id === b.course.attempts[0].sessionId,
  )
})

test('a short day exposes at-risk topics and allows a briefer plan and early finish', async ({ page }) => {
  const name = await createCourse(page, true)
  await paste(page, 'Botany notes', [first, second, third].join('\n\n'))
  await today(page)
  await page.getByRole('button', { name: '5 min', exact: true }).click()
  await expect(page.getByText(/10 more minutes needed/)).toBeVisible()
  await expect(page.getByText(/At risk.*Explain Roots.*Explain Stems/)).toBeVisible()
  await page.getByRole('button', { name: 'Try shorter activities' }).click()
  await expect(page.getByText(/4 more minutes needed/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Explain Roots/ })).toBeVisible()
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.getByRole('button', { name: 'Shorten session' }).click()
  await expect(page.getByText(/Activity 1 of 1/)).toBeVisible()
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('pigment')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Finish session' }).click()
  await page.getByRole('button', { name: 'Back to Today' }).click()
  await expect(page.getByText(/2 unattempted/)).toBeVisible()
  await saved(page, name, (b) => !b.session && b.course.attempts.length === 1)
})

test('a duplicate exam, a practice exercise and a reserved paper keep independent counts', async ({
  page,
}) => {
  const name = await createCourse(page)
  await paste(page, 'Botany notes', [first, second].join('\n\n'))
  const exam = 'Question 1 (8 points) Explain chlorophyll.\nQuestion 2 (2 points) Describe soil erosion.'
  await paste(page, 'May morning', exam, 'exam')
  await paste(page, 'May copy', exam, 'exam', { duplicate: true })
  await paste(page, 'Worksheet', 'Apply your knowledge of roots to a plant.', 'practice')
  await paste(page, 'September', 'Explain how roots absorb water.', 'exam', { heldOut: true })
  await expect(page.getByText('1 complete exam · 1 set aside')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Explain Chlorophyll/ })).toContainText(
    'Appeared on this exam',
  )
  await expect(page.getByRole('button', { name: /^Explain Roots/ })).not.toContainText('Appeared')
  await page.getByRole('button', { name: /^May morning/ }).click()
  const source = page.getByRole('dialog', { name: 'May morning' })
  await expect(source.getByText(/Explain Chlorophyll.*8 points/)).toBeVisible()
  await expect(source.getByText('Missing material', { exact: true })).toBeVisible()
  await source.getByRole('button', { name: 'Close dialog' }).click()
  await today(page)
  await expect(page.getByRole('button', { name: /^Explain Roots/ })).toBeVisible()
  await saved(page, name, (b) => b.course.sources.length === 4 && b.course.objectives.length === 2)
})

async function pdf(name: string, text: string) {
  const doc = await PDFDocument.create()
  doc.addPage().drawText(text)
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
}

test('multiple PDFs can be selected, appended, edited and saved as separate sources', async ({ page }) => {
  const name = await createCourse(page)
  const leaves = await pdf('leaves.pdf', first)
  const roots = await pdf('roots.pdf', second)
  await page.getByRole('button', { name: 'Add source' }).click()
  const form = page.getByRole('dialog', { name: 'Add material' })
  const picker = form.locator('input[type=file]')
  await picker.setInputFiles([leaves, await pdf('stems.pdf', third)])
  await expect(form.getByText('2 PDFs selected')).toBeVisible()
  await form.getByRole('group', { name: leaves.name }).getByLabel('Material name').fill('Leaf pigments')
  await picker.setInputFiles([roots])
  await expect(form.getByText('3 PDFs selected')).toBeVisible()
  await form.getByRole('button', { name: 'Remove stems.pdf' }).click()
  await form.getByRole('button', { name: 'Add material' }).click()
  await expect(form).toBeHidden()
  await saved(page, name, ({ course }) => course.sources.length === 2 && course.objectives.length === 2)

  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: 'Course' }).click()
  for (const [title, file] of [
    ['Leaf pigments', leaves],
    ['roots.pdf', roots],
  ] as const) {
    await page
      .locator('aside')
      .getByRole('button', { name: new RegExp('^' + title) })
      .click()
    const source = page.getByRole('dialog', { name: title })
    const link = await source.getByRole('link', { name: 'Open original PDF' }).getAttribute('href')
    expect(await (await page.request.get(link!)).body()).toEqual(file.buffer)
    await source.getByRole('button', { name: 'Close dialog' }).click()
  }
})

test('a drop skips invalid files and keeps separate exam IDs and mock settings', async ({ page }) => {
  const name = await createCourse(page)
  await page.getByRole('button', { name: 'Add source' }).click()
  const form = page.getByRole('dialog', { name: 'Add material' })
  await form.getByLabel('Material type').selectOption('exam')
  await form.getByRole('button', { name: /Drop PDFs/ }).drop({
    files: [
      await pdf('may.pdf', 'Explain how roots absorb water.'),
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(first) },
      { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') },
      await pdf('june.pdf', 'Describe the role of chlorophyll.'),
    ],
  })
  await expect(form.getByRole('alert')).toContainText('notes.txt')
  await expect(form.getByRole('alert')).toContainText('broken.pdf')
  const may = form.getByRole('group', { name: 'may.pdf' })
  const june = form.getByRole('group', { name: 'june.pdf' })
  await may.getByLabel('Unique exam ID').fill('May')
  await june.getByLabel('Unique exam ID').fill('May')
  await june.getByLabel(/Set aside/).check()
  await form.getByRole('button', { name: 'Add material' }).click()
  await expect(june.getByRole('alert')).toContainText('Already imported')
  await expect(may).toHaveCount(0)
  await june.getByLabel('Unique exam ID').fill('June')
  await form.getByRole('button', { name: 'Add material' }).click()
  await expect(form).toBeHidden()
  await saved(
    page,
    name,
    ({ course: { sources } }) =>
      sources.length === 2 &&
      sources[0].examId === 'May' &&
      !sources[0].heldOut &&
      sources[1].examId === 'June' &&
      !!sources[1].heldOut,
  )
})

test('a failed upload keeps only that PDF for retry and still saves later files', async ({ page }) => {
  const name = await createCourse(page)
  const files = [await pdf('one.pdf', first), await pdf('two.pdf', second), await pdf('three.pdf', third)]
  let uploads = 0
  await page.route('**/api/file?*', (route) =>
    ++uploads === 2 ? route.fulfill({ status: 500 }) : route.continue(),
  )
  await page.getByRole('button', { name: 'Add source' }).click()
  const form = page.getByRole('dialog', { name: 'Add material' })
  await form.locator('input[type=file]').setInputFiles(files)
  const submit = form.getByRole('button', { name: 'Add material' })
  await submit.click()
  await expect(form.getByText(/Added 2 of 3 PDFs/)).toBeVisible()
  await expect(form.getByLabel('Material name')).toHaveValue('two.pdf')
  await saved(page, name, ({ course }) => course.sources.map((s) => s.name).join() === 'one.pdf,three.pdf')
  await submit.click()
  await expect(form).toBeHidden()
  await saved(page, name, ({ course }) => course.sources.length === 3 && course.objectives.length === 3)
  expect(uploads).toBe(4)
})

test('a generated PDF retains source page links and flags the slide needing details', async ({ page }) => {
  const name = await createCourse(page)
  const doc = await PDFDocument.create()
  const titles: Record<number, string> = {
    6: 'Network diagrams\nDescribe the diagram below.',
    27: 'Least privilege\nGrant only the permissions needed for a task.',
    32: 'Defense in depth\nUse multiple independent controls.',
  }
  for (let i = 1; i <= 32; i++) {
    const slide = doc.addPage()
    slide.drawText(titles[i] || 'Chapter 1 Network security', { x: 30, y: 650, size: 14, lineHeight: 20 })
  }
  const bytes = Buffer.from(await doc.save())
  await page.getByRole('button', { name: 'Add source' }).click()
  const form = page.getByRole('dialog', { name: 'Add material' })
  await form.locator('input[type=file]').setInputFiles({
    name: 'slides.pdf',
    mimeType: 'application/pdf',
    buffer: bytes,
  })
  await expect(form.getByText(/slides.pdf.*32 pages/)).toBeVisible({ timeout: 15000 })
  await expect(form.getByText(/1 page needs attention/)).toBeVisible()
  await form.getByRole('button', { name: 'Add material' }).click()
  await expect(form).toBeHidden()
  await saved(page, name, (b) => b.course.sources[0]?.pages.length === 32)
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: 'Course' }).click()
  const source = page.getByRole('dialog', { name: 'slides.pdf' })
  for (const number of [27, 32]) {
    const topic = number === 27 ? /^Explain Least privilege/ : /^Explain Defense in depth/
    await page.getByRole('button', { name: topic }).click()
    await page.getByRole('button', { name: 'slides.pdf · p. ' + number }).click()
    await expect(source.getByLabel('Source page', { exact: true })).toHaveValue(String(number))
    const original = source.getByRole('link', { name: 'Open original PDF' })
    const link = await original.getAttribute('href')
    expect(link).toContain('#page=' + number)
    if (number === 27) {
      const response = await page.request.get(link!)
      expect(await response.body()).toEqual(bytes)
    }
    await source.getByRole('button', { name: 'Close dialog' }).click()
  }
  const flagged = page.getByRole('button', { name: /^Explain Network diagrams/ })
  await expect(flagged).toContainText('Missing material')
  await page.getByRole('button', { name: /^slides.pdf.*attention/ }).click()
  await expect(source.getByLabel('Source page', { exact: true })).toHaveValue('6')
  await expect(source.getByText(/Grading needs readable evidence/)).toBeVisible()
  await source
    .getByLabel('Missing text or diagram details')
    .fill('Two separate devices connect through a router.')
  await source.getByRole('button', { name: 'Save details' }).click()
  await source.getByRole('button', { name: 'Close dialog' }).click()
  await expect(flagged).not.toContainText('Missing material')
  await saved(page, name, (b) => !!b.course.sources[0]?.pages[5]?.details)
})

test('a reserved exam has a running timer, no hints and a saved answer for manual review', async ({
  page,
}) => {
  const name = await createCourse(page)
  await paste(page, 'June paper', 'Explain how roots absorb water.', 'exam', { heldOut: true })
  await expect(page.getByText('0 complete exams · 1 set aside')).toBeVisible()
  await page.getByRole('button', { name: /^June paper/ }).click()
  await page.getByRole('button', { name: 'Begin timed exam' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await expect(page.getByRole('button', { name: /hint/i })).toHaveCount(0)
  const answer = 'Root hairs increase the area for absorption.'
  await page.getByLabel('Your answer').fill(answer)
  await saved(page, name, (b) => b.mock?.answers[0] === answer)
  await page.reload()
  await expect(page.getByLabel('Your answer')).toHaveValue(answer)
  await page.getByRole('button', { name: 'Finish exam' }).first().click()
  await page.getByRole('button', { name: 'Submit answers' }).click()
  await expect(page.getByText(/saved for manual review/)).toBeVisible()
  await expect(page.getByText(answer, { exact: true })).toBeVisible()
  await saved(
    page,
    name,
    (b) => !!b.mock?.finished && !b.course.attempts.length && !b.course.objectives.length,
  )
})

test('the browser goes back and forward between screens and closes dialogs first', async ({ page }) => {
  const name = await createCourse(page)
  const current = page.getByRole('navigation').locator('[aria-current=page]')
  await expect(page).toHaveURL(/#course$/)
  await page.getByRole('navigation').getByRole('button', { name: 'Study' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await page.goBack()
  await expect(current).toHaveText('Course')
  await page.goBack()
  await expect(current).toHaveText('Today')
  await page.goForward()
  await expect(current).toHaveText('Course')

  // Back closes the dialog and stays, without losing the way forward.
  await page.getByRole('button', { name: 'Add source' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page).toHaveURL(/#course$/)
  await expect(current).toHaveText('Course')
  await page.goForward()
  await expect(current).toHaveText('Study')

  // The place in the history survives a reload.
  await page.reload()
  await expect(current).toHaveText('Study')
  await page.goBack()
  await expect(current).toHaveText('Course')
  await page.goBack()
  await expect(current).toHaveText('Today')

  await page.evaluate(() => (location.hash = 'percorso'))
  await expect(current).toHaveText('Percorso')
  await page.goBack()
  await expect(current).toHaveText('Today')
})

test('back does not leave a running exam, and returns to the course from its review', async ({ page }) => {
  const name = await createCourse(page)
  await paste(page, 'Final paper', 'Question 1: Why do roots have hairs?', 'exam', { heldOut: true })
  await page
    .locator('aside')
    .getByRole('button', { name: /^Final paper/ })
    .click()
  await page.getByRole('button', { name: 'Begin timed exam' }).click()
  await page.getByLabel('Your answer').fill('More area')
  await page.goBack()
  await expect(page).toHaveURL(/#exam$/)
  await expect(page.getByLabel('Your answer')).toHaveValue('More area')
  await page.getByRole('navigation').getByRole('button', { name: 'Today' }).click()
  await expect(page).toHaveURL(/#exam$/)
  await page.getByRole('button', { name: 'Finish exam' }).first().click()
  await page.getByRole('button', { name: 'Submit answers' }).click()
  await expect(page.getByText(/saved for manual review/)).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByText('More area', { exact: true })).toBeVisible()
})

test('the next activity restores its own example after a review and reload', async ({ page }) => {
  await page.goto('/')
  const header = page.locator('header')
  await header.getByRole('button', { expanded: false }).click()
  await page.getByRole('button', { name: /Network Security.*Sample course/ }).click()
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByText(/A contractor needs to read one report/)).toBeVisible()
  await page.getByLabel('Your answer').fill('Read-only access to the report until the end of the day.')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await expect(page.getByText(/Confirmed on review · Next review/)).toBeVisible()
  await page.getByRole('button', { name: 'Next activity' }).click()
  await saved(
    page,
    'Network Security',
    (b) => b.session?.index === 1 && !b.session?.attemptId && !b.session?.lesson,
  )
  await page.reload()
  await expect(page.getByText(/A badge opens the office door/)).toBeVisible()
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('A second independent control would still protect the system.')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Next activity' }).click()
  await page.getByRole('button', { name: 'Try a question' }).click()
  await page.getByLabel('Your answer').fill('Mail')
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByRole('button', { name: 'Finish session' }).click()
  await saved(page, 'Network Security', (b) => !b.session && b.course.attempts.length === 8)
})

test('personal course topic editing, syllabus coverage, manual reference and merge', async ({ page }) => {
  const name = await createCourse(page)
  await paste(page, 'Scope', 'Chapter 1 Plants\nChlorophyll\nRoots', 'syllabus')
  await paste(page, 'Lecture', [first, third].join('\n\n'))
  await expect(page.getByRole('button', { name: /^Explain Roots/ })).toContainText('Missing material')
  await expect(page.getByRole('button', { name: /^Explain Stems/ })).toContainText('Outside syllabus')
  await page.getByRole('button', { name: 'Add topic' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Topic', { exact: true }).fill('Another plant pigment')
  await modal.getByText('Source references', { exact: false }).click()
  await modal.getByLabel(/Lecture.*Chlorophyll/).check()
  await modal.getByRole('button', { name: 'Add topic' }).click()
  await page.getByRole('button', { name: /^Another plant/ }).click()
  await page.getByRole('button', { name: 'Edit topic' }).click()
  await modal.getByLabel('Merge into').selectOption({ label: 'Explain Chlorophyll' })
  await modal.getByRole('button', { name: 'Merge topics' }).click()
  await saved(page, name, (b) => b.course.objectives.length === 3 && b.course.objectives[0].refs.length === 2)
  await today(page)
  await expect(page.getByText('1 topic is not in your plan yet')).toBeVisible()
  await expect(page.getByText(/no readable text.*Explain Roots/)).toBeVisible()
  await expect(page.getByText(/Syllabus coverage · 2 unattempted/)).toBeVisible()
})

test('a long list of topics starts folded, stays short on Today and explains what is missing', async ({
  page,
}) => {
  const name = await createCourse(page, true)
  const plants = Array.from({ length: 40 }, (_, i) => `Plant${i + 1} is a species.`)
  await paste(page, 'Flora', plants.join('\n\n'))
  await paste(page, 'Scope', 'Chapter 1 Extras\nLichens\nPlant1', 'syllabus')
  await saved(page, name, (b) => b.course.objectives.length === 41)
  const lichens = page.getByRole('button', { name: /^Explain Lichens/ })
  await expect(page.getByText('0 of 2 tried')).toBeVisible()
  await expect(lichens).toBeHidden()

  await expect(page.getByText('1 topic needs material.')).toBeVisible()
  await page.getByRole('button', { name: 'Show only these' }).click()
  await expect(page.getByText('0 of 1 tried')).toBeVisible()
  await lichens.click()
  await expect(page.getByText(/Your notes don’t cover this yet/)).toBeVisible()
  await page.getByRole('button', { name: 'Show all topics' }).click()
  await expect(page.getByText('0 of 2 tried')).toBeVisible()

  // Without the syllabus every plant is in scope and most of them are at risk.
  await saved(page, name, (b) => b.course.sources.length === 2)
  const { rev, workspace }: { rev: number; workspace: Workspace } = await (
    await page.request.get('/api/state')
  ).json()
  const { course } = workspace.books.find((b) => b.id === workspace.current)!
  for (const topic of course.objectives) topic.include = true
  await page.request.post('/api/state', {
    data: { rev, workspace },
    headers: { origin: new URL(page.url()).origin },
  })
  await page.reload()
  await today(page)
  await expect(page.getByText(/At risk ·.* and \d+ more$/)).toBeVisible()
})

test('a course saved with undecoded bullets is readable again without importing it twice', async ({
  page,
}) => {
  const name = await createCourse(page)
  await paste(page, 'Slides', 'Firewall\nA firewall filters the traffic between two networks.')
  await saved(page, name, (b) => b.course.sources.length === 1)
  const { rev, workspace }: { rev: number; workspace: Workspace } = await (
    await page.request.get('/api/state')
  ).json()
  const { course } = workspace.books.find((b) => b.id === workspace.current)!
  Object.assign(course.sources[0].pages[0], {
    text: 'Firewall\n\uf06e\nfilters the traffic between two networks',
    needsAttention: true,
    reason: 'Some text could not be decoded. Check the original and supply the missing text.',
  })
  course.objectives[0].missing = true
  await page.request.post('/api/state', {
    data: { rev, workspace },
    headers: { origin: new URL(page.url()).origin },
  })
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: 'Course' }).click()
  const topic = page.getByRole('button', { name: /^Explain Firewall/ })
  await expect(topic).toContainText('Not attempted')
  await topic.click()
  await page.getByRole('button', { name: /Slides.*¶ 1/ }).click()
  await expect(page.getByText('• filters the traffic between two networks')).toBeVisible()
})
