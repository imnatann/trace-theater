import { summarizeSession } from '../src/studio/aggregate'
import type { Recording } from '../src/studio/data'
import { test, expect } from '@playwright/test'

test('a waiting watch explains why past sessions do not run and shows real progress', async ({
  page,
}) => {
  const since = Date.now() - 300000
  const recordings: Recording[] = Array.from({ length: 16 }, (_, i) => ({
    id: 'omp-' + i,
    repo: 'atlas',
    harness: 'OMP',
    started: since - 200000 - i * 1000,
    skipped: 0,
    parent: i < 12 ? 'omp-12' : undefined,
    events: [
      { id: 'user', name: 'user', type: 'user', start: since - 180000 },
      { id: 'second', name: 'user', type: 'user', start: since - 170000 },
      { id: 'test', name: 'test', type: 'tool', ms: 251, error: i === 12, start: since - 150000 },
    ],
  }))
  const sessions = recordings.map(summarizeSession)
  let checking = 0
  let work = false
  let stop = false
  const counts = { child: 12, multiple: 4, empty: 0, readOnly: 0, edits: 0 }
  const fresh = { child: 0, multiple: 0, empty: 0, readOnly: 0, edits: 0 }
  const report = {
    phase: 'baseline',
    id: 'omp-new',
    reason: 'Replaying with current instructions',
    before: [],
    after: [],
  }
  let updated = since
  await page.route('**/*', async (r) => {
    const u = new URL(r.request().url())
    if (r.request().resourceType() === 'document') {
      const res = await r.fetch()
      return r.fulfill({
        response: res,
        body: (await res.text()).replace('<head>', '<head><meta name="tt-local" content="test">'),
      })
    }
    if (u.pathname === '/api/fixes')
      return r.fulfill({ json: { project: 'atlas', available: true, active: [] } })
    if (u.pathname === '/api/session') {
      expect(u.searchParams.get('id')).toBe('omp-12')
      expect(u.searchParams.get('chat')).not.toBe('1')
      return r.fulfill({ json: recordings[12] })
    }
    if (u.pathname === '/api/index') {
      if (u.searchParams.has('refresh')) {
        checking++
        updated = Date.now() + 50
      }
      return r.fulfill({
        json: { version: 1, scanning: false, updated, sessions, total: 16, skipped: 0 },
      })
    }
    if (u.pathname === '/api/autopilot') {
      if (r.request().method() === 'POST') {
        expect(r.request().postDataJSON().action).toBe('stop')
        stop = true
      }
      const watch = {
        since,
        updated,
        scanning: false,
        total: 16,
        newCount: 0,
        counts,
        fresh,
        settlingUntil: 0,
      }
      return r.fulfill({
        json: {
          remaining: stop || work ? 0 : 1,
          running: work && !stop,
          history: work && !stop ? [report] : [],
          startedAt: Date.now() - 5000,
          until: since + 3600000,
          watch,
        },
      })
    }
    return r.continue()
  })
  await page.goto('./#experiments')
  await expect(page.locator('.ap-wait')).toContainText('Waiting for a new OMP edit')
  await expect(page.locator('.ap-breakdown')).toContainText(
    '12 subagent sessions · 4 with multiple prompts',
  )
  await expect(page.locator('.ap')).toContainText('No model is running')
  await expect(page.locator('.ap')).not.toContainText('Running')
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect.poll(() => checking).toBe(1)
  await expect(page.getByRole('button', { name: 'Check now' })).toBeEnabled()
  await expect(page.locator('.ap-review')).toContainText('1 failed tool call')
  await page.getByRole('button', { name: 'View session', exact: true }).click()
  await expect(page.locator('.st-row').first()).toBeVisible()
  await page.getByText('Back', { exact: true }).click()
  await expect(page.locator('.ap-wait')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  work = true
  await expect(page.locator('.ap-steps [aria-current]')).toContainText('Replay & compare')
  await page.getByRole('button', { name: 'Stop replay' }).click()
  await expect(page.getByRole('button', { name: 'Set up Autopilot' })).toBeVisible()
  await page.getByRole('button', { name: 'Set up Autopilot' }).click()
  await expect(page.locator('.ap-settings')).toContainText('This waits for a future edit')
})
