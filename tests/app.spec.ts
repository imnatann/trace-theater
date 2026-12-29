import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('./#replay')
  await expect(page.getByRole('heading', { name: 'Market research agent' })).toBeVisible()
})

test('follows a failed tool to its retry and replays without calling a model', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  await page.getByText(/View retry/).click()
  await expect(page.getByText(/Retry of/)).toBeVisible()
  await page.getByLabel('Jump to error').click()
  await expect(page.getByText('429 Too Many Requests')).toBeVisible()
  await page.getByRole('tab', { name: 'Raw' }).click()
  await expect(page.locator('aside pre')).toContainText('web_search')
  const slider = page.getByLabel('Timeline position')
  await slider.press('Home')
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await page.getByLabel('Playback speed').selectOption('4')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect
    .poll(async () => Number(await slider.getAttribute('aria-valuenow')))
    .toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByLabel('Step forward').click()
  await page.getByLabel('Step backward').click()
  expect(requests.filter((x) => !x.endsWith('woff2'))).toEqual([])
})

test('search, filter, collapse and switch demos', async ({ page }) => {
  await page.getByLabel('Collapse Research agent').click()
  await expect(page.getByRole('treeitem')).toHaveCount(1)
  await page.keyboard.press('/')
  await page.getByRole('textbox').fill('web_search')
  await expect(page.getByRole('treeitem', { name: /web_search/ })).toHaveCount(2)
  await page.getByLabel('Filter spans').selectOption('error')
  await expect(page.getByRole('treeitem', { name: /web_search/ })).toHaveCount(1)
  await page.getByTitle('Switch trace').click()
  await page.getByRole('button', { name: 'Support triage agent' }).click()
  await expect(page.getByLabel('Jump to error')).toBeDisabled()
})

test('rejects invalid paste, then reads OTLP locally, exports and clears', async ({ page }) => {
  await page.getByRole('button', { name: 'Import trace', exact: true }).click()
  await page.getByText('Paste JSON').click()
  const input = page.getByLabel('Trace JSON')
  await input.fill('{"name":"empty","id":"x","spans":[]}')
  await page.getByText('Import pasted JSON').click()
  await expect(page.getByRole('alert').last()).toBeVisible()
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  const span = {
    name: 'private tool',
    traceId: 't1',
    spanId: 's1',
    startTimeUnixNano: '1200000000000',
    endTimeUnixNano: '1200500000000',
  }
  await input.fill(JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: [span] }] }] }))
  await page.getByText('Import pasted JSON').click()
  await expect(page.getByRole('heading', { name: 'private tool', level: 1 })).toBeVisible()
  await page.getByTitle('Switch trace').click()
  const download = page.waitForEvent('download')
  await page.getByText('Export current trace').click()
  expect((await download).suggestedFilename()).toBe('t1.json')
  await page.getByTitle('Switch trace').click()
  await page.getByText('Clear imported traces').click()
  await expect(page.getByRole('heading', { name: 'Market research agent' })).toBeVisible()
  expect(requests.filter((x) => x.startsWith('http') && !x.endsWith('woff2'))).toEqual([])
})

test('mobile file import and dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.getByLabel('Switch theme').click()
  await page.getByText('Import trace', { exact: true }).click()
  await page.locator('input[type=file]').setInputFiles('public/examples/checkout.json')
  await expect(page.getByRole('heading', { name: 'Checkout recovery agent' })).toBeVisible()
  await page.getByRole('treeitem').first().click()
  await expect(page.getByRole('complementary')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})
