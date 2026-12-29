import { expect, test } from '@playwright/test'

test('inspect a fixed call, jump into replay, and find a slower step', async ({ page }) => {
  await page.goto('./#compare')
  const rows = page.locator('.sd-row')
  await page.getByLabel('Filter spans').selectOption('errors')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Fixed')
  await rows.first().click()
  await expect(page.locator('dialog aside')).toHaveCount(2)
  await expect(page.locator('dialog')).toContainText('429 Too Many Requests')
  await page.locator('.cmpPair header .cmpBtn').last().click()
  await expect(page.locator('h1')).toContainText('v2')
  await expect(page.locator('.insp-name')).toHaveText('web_search')
  await page.locator('nav').getByText('Compare').click()
  await page.getByLabel('Filter spans').selectOption('slower')
  await expect(rows.filter({ hasText: 'verify_citations' })).toContainText('+250 ms')
})

test('local rates follow their traces through swap and the report omits payloads', async ({
  page,
}) => {
  await page.goto('./#compare')
  const t = (name: string, tokens: number) => ({
    id: name,
    name,
    spans: [
      {
        id: 's',
        name: 'PRIVATE_SPAN',
        input: 'PRIVATE_INPUT',
        kind: 'llm',
        start: 0,
        end: 10,
        status: 'ok',
        tokens,
      },
    ],
  })
  await page.getByText('Import trace', { exact: true }).click()
  await page.getByText('Paste JSON').click()
  await page
    .getByLabel('Trace JSON')
    .fill(JSON.stringify([t('PRIVATE_A', 1000), t('PRIVATE_B', 2000)]))
  await page.getByText('Import pasted JSON').click()
  await page.getByLabel('Cost settings').click()
  await page.locator('input[name=a]').fill('10')
  await page.locator('input[name=b]').fill('2')
  await page.getByText('Apply rates').click()
  const cost = page.locator('[data-metric=cost]')
  await expect(cost).toContainText('estimated')
  await expect(cost).toContainText('−$0.006')
  await page.getByLabel('Swap runs').click()
  await expect(cost).toContainText('+$0.006')
  await page.getByLabel('Share summary').click()
  const md = await page.getByLabel('Comparison Markdown').inputValue()
  expect(md).toContain('estimated')
  expect(md).not.toContain('PRIVATE')
  const download = page.waitForEvent('download')
  await page.getByText('Save .md').click()
  expect((await download).suggestedFilename()).toBe('trace-comparison.md')
})

test('a missing measurement never appears as savings on a matched span', async ({ page }) => {
  await page.goto('./#compare')
  const base = { id: 'test', name: 's', kind: 'llm', start: 0, end: 123, status: 'ok' }
  await page.getByText('Import trace', { exact: true }).click()
  await page.getByText('Paste JSON').click()
  await page.getByLabel('Trace JSON').fill(
    JSON.stringify([
      { id: 'a', name: 'a', spans: [{ ...base, tokens: 120, costUsd: 0.21 }] },
      { id: 'b', name: 'b', spans: [base] },
    ]),
  )
  await page.getByText('Import pasted JSON').click()
  await expect(page.locator('.sd-row .sd-dash')).toHaveCount(2)
  await expect(page.locator('[data-metric=cost] .mDelta')).toHaveText('—')
})
test('a finished candidate is silent at baseline end and keyboard selection follows the lane', async ({
  page,
}) => {
  await page.goto('./#compare')
  const timeline = page.locator('.tt-dual')
  await timeline.press('End')
  await timeline.press('ArrowDown')
  await expect(timeline).toContainText('Finished')
  await timeline.press('Enter')
  await expect(page.locator('dialog')).toHaveCount(0)
  await timeline.press('Home')
  await timeline.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Compare spans' })).toBeVisible()
  await expect(page.locator('.insp-name')).toHaveText(['Research agent', 'Research agent'])
})

test('independent side pickers preserve the other selection', async ({ page }) => {
  await page.goto('./#compare')
  await page.getByLabel('Import candidate').click()
  await page.locator('input[type=file]').setInputFiles('public/examples/support.json')
  await expect(page.getByLabel('Candidate run').locator('option:checked')).toContainText(
    'Support triage',
  )
  await page.getByLabel('Import baseline').click()
  await page.locator('input[type=file]').setInputFiles('public/examples/checkout.json')
  await expect(page.getByLabel('Baseline run').locator('option:checked')).toContainText(
    'Checkout recovery',
  )
  await expect(page.getByLabel('Candidate run').locator('option:checked')).toContainText(
    'Support triage',
  )
  await page.getByLabel('Clear imported traces').click()
  await expect(page.getByLabel('Baseline run').locator('option:checked')).toContainText(
    'Market research',
  )
})
