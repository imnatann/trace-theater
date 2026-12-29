import { test } from 'node:test'
import assert from 'node:assert/strict'
import { report } from '../src/report.ts'
import { formatMetric } from '../src/metrics.ts'
import type { Metric, Pair, Reading, Stats } from '../src/comparisonTypes.ts'
import type { Span } from '../src/types.ts'

const r = (value: number | undefined, source: Reading['source'] = 'recorded'): Reading => ({
  value,
  source,
})
const stats = (o: Partial<Record<Metric, Reading>> = {}): Stats => ({
  duration: o.duration ?? r(1000),
  tokens: o.tokens ?? r(100),
  cost: o.cost ?? r(0.01),
  errors: o.errors ?? r(0),
})
const row = (md: string, label: string) => md.split('\n').find((l) => l.startsWith(`| ${label} |`))!

test('shows signed B - A deltas and percents for every metric', () => {
  const md = report(
    stats({ duration: r(2000), tokens: r(100), cost: r(0.5), errors: r(3) }),
    stats({ duration: r(1500), tokens: r(250), cost: r(0.25), errors: r(0) }),
    [],
  )
  const dur = row(md, 'Elapsed')
  assert.ok(dur.includes('-' + formatMetric('duration', 500)))
  assert.ok(dur.includes('-25.0%'))
  const tok = row(md, 'Tokens')
  assert.ok(tok.includes('+' + formatMetric('tokens', 150)))
  assert.ok(tok.includes('+150.0%'))
  const cost = row(md, 'Cost')
  assert.ok(cost.includes('-' + formatMetric('cost', 0.25)))
  assert.ok(cost.includes('-50.0%'))
  const err = row(md, 'Errors')
  assert.ok(err.includes('-' + formatMetric('errors', 3)))
  assert.ok(err.includes('-100.0%'))
})

test('omits percent when baseline is zero or partial, and shows a dash for missing values', () => {
  const md = report(
    stats({
      duration: r(undefined, 'missing'),
      tokens: r(0),
      errors: r(2, 'partial'),
    }),
    stats({ duration: r(1000), tokens: r(50), errors: r(0) }),
    [],
  )
  assert.ok(row(md, 'Elapsed').includes('| — |'))
  const tok = row(md, 'Tokens')
  assert.ok(tok.includes('+' + formatMetric('tokens', 50)))
  assert.ok(tok.endsWith('| — |'))
  const err = row(md, 'Errors')
  assert.ok(err.includes('2 (partial) | 0 | — | — |'))
  assert.ok(err.endsWith('| — |'))
})

test('counts fixed, regressed, added and removed pairs', () => {
  const pair = (change: Pair['change']): Pair => ({ key: 'k', depth: 0, change })
  const md = report(stats(), stats(), [
    pair('fixed'),
    pair('fixed'),
    pair('regressed'),
    pair('added'),
    pair('added'),
    pair('added'),
    pair('removed'),
    pair('changed'),
    pair('unchanged'),
  ])
  assert.match(md, /Spans · 2 fixed, 1 regressed, 3 added, 1 removed/)
})

test('reports partial, missing and estimated state counts per side', () => {
  const md = report(
    stats({ duration: r(1000, 'estimated'), tokens: r(undefined, 'missing') }),
    stats({ cost: r(0.01, 'partial'), errors: r(0, 'estimated') }),
    [],
  )
  assert.ok(md.includes('Baseline · 0 partial, 1 missing, 1 estimated'))
  assert.ok(md.includes('Candidate · 1 partial, 0 missing, 1 estimated'))
  assert.match(row(md, 'Cost'), /partial/)
})

test('never leaks raw trace text', () => {
  const secret = 'SUPER_SECRET_TRACE_TEXT'
  const span = (extra: Partial<Span> = {}): Span => ({
    id: secret + '-id',
    name: secret + '-name',
    kind: 'tool',
    start: 0,
    end: 5,
    status: 'error',
    error: secret + '-err',
    input: { secret },
    output: [secret],
    attributes: { token: secret },
    ...extra,
  })
  const pairs: Pair[] = [
    { key: secret + '-key', a: span(), b: span({ status: 'ok' }), depth: 0, change: 'fixed' },
    { key: secret + '-key2', b: span(), depth: 1, change: 'added' },
  ]
  const md = report(stats(), stats(), pairs)
  assert.ok(!md.includes(secret))
  assert.match(md, /Spans · 1 fixed, 0 regressed, 1 added, 0 removed/)
})
