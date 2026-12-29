import { test, expect } from '@playwright/test'

test('dashboard drill-down, privacy, reveal and return', async ({ page }) => {
  const network: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) network.push(r.url())
  })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.getByLabel('All harnesses').selectOption('OMP')
  await page.getByLabel('Date range').selectOption('Last 30 days')
  await page.locator('.tt-signal.latency button').first().click()
  await expect(page.getByLabel('Sort events')).toHaveValue('Slowest')
  await expect(page.locator('.st-row').first()).toBeVisible()
  await page.getByText('Clear filters').click()
  await expect(page.locator('.st-snippet')).toHaveCount(0)
  await page.getByText('Show chat text').click()
  await expect(page.locator('.st-snippet').first()).toBeVisible()
  await page.getByText('Hide chat text').click()
  await expect(page.locator('.st-snippet')).toHaveCount(0)
  await page.getByText('Back', { exact: true }).click()
  await expect(page.getByLabel('Date range')).toHaveValue('Last 30 days')
  expect(network).toEqual([])
})

test('sessions from a model breakdown go to A/B comparison', async ({ page }) => {
  await page.goto('./#models')
  await page.locator('.tt-name').first().click()
  await expect(page.getByRole('heading', { name: 'Sessions' })).toBeVisible()
  const picks = page.getByRole('checkbox')
  await picks.nth(1).check()
  await picks.first().check()
  await expect(picks.nth(2)).toBeDisabled()
  await page.getByText('Compare 2/2').click()
  await expect(page.getByRole('heading', { name: 'Compare runs' })).toBeVisible()
})

test('track a baseline against a matching candidate', async ({ page }) => {
  await page.goto('./#experiments')
  await page.getByText('Set baseline').first().click()
  const candidate = page.getByLabel('Candidate run')
  await expect(candidate).toBeVisible()
  await candidate.selectOption({ index: 1 })
  await expect(page.getByRole('columnheader', { name: 'Change' })).toBeVisible()
  await page.getByRole('button', { name: 'Compare runs' }).click()
  await expect(page.getByRole('heading', { name: 'Compare runs' })).toBeVisible()
})

test('mobile navigation keeps chart and session detail in viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('./')
  await page.getByLabel('Menu', { exact: true }).click()
  await page.locator('nav').getByText('Tool calls').click()
  await page.locator('.tt-name').first().click()
  await page.locator('.tt-name').first().click()
  await expect(page.locator('.st-row').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})
