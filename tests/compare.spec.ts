import { test, expect, type Page } from '@playwright/test'
import type { Span, Trace } from '../src/types'

const run = (id: string, name: string, end: number, extra: Partial<Trace> = {}): Trace => ({
  id,
  name,
  spans: [{ id: 'root', name: 'Root', kind: 'agent', start: 0, end, status: 'ok' }],
  ...extra,
})

const tile = (page: Page, metric: string) => page.locator(`[data-metric="${metric}"]`)

async function openCompare(page: Page) {
  await page.goto('./#compare')
  await expect(page.getByRole('heading', { name: 'Compare runs' })).toBeVisible()
}

async function expectMetric(page: Page, metric: string, a: string, b: string) {
  const loc = tile(page, metric)
  await expect(loc).toBeVisible()
  await expect(loc).toContainText(a)
  await expect(loc).toContainText(b)
  await expect
    .poll(async () => {
      const text = (await loc.innerText()).replace(/\s+/g, ' ')
      const i = text.indexOf(a)
      const j = text.indexOf(b)
      return i >= 0 && j > i
    })
    .toBe(true)
}

async function importPair(
  page: Page,
  a: { file: string; trace: Trace },
  b: { file: string; trace: Trace },
) {
  await page.getByRole('button', { name: 'Import trace', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(
    [a, b].map(({ file, trace }) => ({
      name: file,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(trace)),
    })),
  )
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('default demo compares A and B metrics and swaps runs', async ({ page }) => {
  await openCompare(page)
  await expectMetric(page, 'duration', '14.80 s', '10.40 s')
  await expectMetric(page, 'tokens', '2,228', '1,792')
  await expectMetric(page, 'cost', '$0.0168', '$0.0126')
  await expectMetric(page, 'errors', '1', '0')

  await page.getByRole('button', { name: 'Swap runs' }).click()
  await expectMetric(page, 'duration', '10.40 s', '14.80 s')
  await expectMetric(page, 'tokens', '1,792', '2,228')
  await expectMetric(page, 'cost', '$0.0126', '$0.0168')
  await expectMetric(page, 'errors', '0', '1')
})

test('imports two native JSON files in A/B order without network requests', async ({ page }) => {
  await openCompare(page)
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))

  await importPair(
    page,
    {
      file: 'baseline.json',
      trace: run('baseline-id', 'Baseline run', 2000, { tokens: 1000, costUsd: 0.0123 }),
    },
    {
      file: 'candidate.json',
      trace: run('candidate-id', 'Candidate run', 1000, { tokens: 500, costUsd: 0.0045 }),
    },
  )

  await expect(page.getByLabel('Baseline run').locator('option:checked')).toContainText(
    'Baseline run',
  )
  await expect(page.getByLabel('Candidate run').locator('option:checked')).toContainText(
    'Candidate run',
  )
  await expectMetric(page, 'duration', '2.00 s', '1.00 s')
  await expectMetric(page, 'tokens', '1,000', '500')
  await expectMetric(page, 'cost', '$0.0123', '$0.0045')
  expect(requests.filter((url) => url.startsWith('http') && !url.endsWith('.woff2'))).toEqual([])
})

test('shows recorded zero cost as $0 and missing cost as unknown without fake savings', async ({
  page,
}) => {
  await openCompare(page)
  await importPair(
    page,
    {
      file: 'zero.json',
      trace: run('zero-cost', 'Zero cost run', 1000, { tokens: 120, costUsd: 0 }),
    },
    {
      file: 'missing.json',
      trace: run('missing-cost', 'Missing cost run', 800, { tokens: 100 }),
    },
  )

  await expectMetric(page, 'cost', '$0', '—')
  const cost = (await tile(page, 'cost').innerText()).replace(/\s+/g, ' ')
  expect(cost).toMatch(/A \$0/)
  expect(cost).toMatch(/B —/)
  expect(cost).not.toContain('%')
  expect(cost.match(/\$/g) ?? []).toHaveLength(1)
  expect(cost).not.toMatch(/sav(e|ing)/i)
  expect(cost.endsWith('—')).toBe(true)

  await page.getByRole('button', { name: 'Swap runs' }).click()
  await expectMetric(page, 'cost', '—', '$0')
  const swapped = (await tile(page, 'cost').innerText()).replace(/\s+/g, ' ')
  expect(swapped).not.toContain('%')
  expect(swapped.match(/\$/g) ?? []).toHaveLength(1)
  expect(swapped.endsWith('—')).toBe(true)
})

test('loads two files with the same trace ID as separate runs', async ({ page }) => {
  await openCompare(page)
  const shared = 'shared-trace-id'
  await importPair(
    page,
    {
      file: 'first.json',
      trace: run(shared, 'Shared ID baseline', 1200, { tokens: 100, costUsd: 0.0012 }),
    },
    {
      file: 'second.json',
      trace: run(shared, 'Shared ID candidate', 900, { tokens: 80, costUsd: 0.0008 }),
    },
  )

  await expect(page.getByLabel('Baseline run').locator('option:checked')).toContainText(
    'Shared ID baseline',
  )
  await expect(page.getByLabel('Candidate run').locator('option:checked')).toContainText(
    'Shared ID candidate',
  )
  await expectMetric(page, 'duration', '1.20 s', '900 ms')
  await expectMetric(page, 'tokens', '100', '80')
  await expectMetric(page, 'cost', '$0.0012', '$0.0008')
})

test('uses top-level tokens and costUsd instead of span sums', async ({ page }) => {
  await openCompare(page)
  const spansA: Span[] = [
    {
      id: 's1',
      name: 'Work',
      kind: 'llm',
      start: 0,
      end: 1000,
      status: 'ok',
      tokens: 11,
      costUsd: 0.0001,
    },
  ]
  const spansB: Span[] = [
    {
      id: 's1',
      name: 'Work',
      kind: 'llm',
      start: 0,
      end: 900,
      status: 'ok',
      tokens: 999,
      costUsd: 0.5,
    },
  ]
  await importPair(
    page,
    {
      file: 'totals-a.json',
      trace: run('totals-a', 'Top totals baseline', 1000, {
        tokens: 500,
        costUsd: 0.0123,
        spans: spansA,
      }),
    },
    {
      file: 'totals-b.json',
      trace: run('totals-b', 'Top totals candidate', 900, {
        tokens: 400,
        costUsd: 0.0045,
        spans: spansB,
      }),
    },
  )

  await expectMetric(page, 'tokens', '500', '400')
  await expectMetric(page, 'cost', '$0.0123', '$0.0045')
  await expectMetric(page, 'duration', '1.00 s', '900 ms')
})

test('375px mobile compare has no horizontal page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await openCompare(page)
  await expect(tile(page, 'duration')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
})
