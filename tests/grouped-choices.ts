import { expect, type Page } from '@playwright/test'
import type { Contents } from '../lib/path'

/** The first choice is made explicitly by each scenario. Find the remaining
 * options by their text, never by letter, even after reloading a draft. */
export async function completeGroup(page: Page, count: 3 | 4 | 5 | 10, correct = true) {
  const item = (i: number) => page.getByRole('group', { name: 'Quesito ' + i + ' di ' + count, exact: true })
  const first = await item(1).getByRole('heading').innerText()
  const { workspace } = await (await page.request.get('/api/state')).json()
  const { contents }: { contents: Contents } = await (
    await page.request.get('/api/path?book=' + workspace.current)
  ).json()
  const exercise = Object.values(contents)
    .flatMap((c) => c.exercises)
    .find((e) => e.question === first)
  if (exercise?.type !== 'choice' || !exercise.followUps) throw Error('Expected choice set for ' + first)
  expect(exercise.followUps).toHaveLength(count - 1)
  const submit = page.getByRole('button', { name: 'Correggi', exact: true })
  await expect(submit).toBeDisabled()
  for (const [i, q] of exercise.followUps.entries()) {
    const region = item(i + 2)
    await expect(region.getByRole('heading')).toHaveText(q.question)
    const options = q.options.filter((o) => o.correct === correct)
    for (const option of correct ? options : options.slice(0, 1)) {
      await region
        .getByRole('button')
        .filter({ has: page.getByText(option.text, { exact: true }) })
        .click()
    }
  }
  await expect(submit).toBeEnabled()
}
