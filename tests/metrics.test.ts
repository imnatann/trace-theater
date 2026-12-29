import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarize, delta, formatMetric } from '../src/metrics.ts'
import type { Span, Trace } from '../src/types.ts'

const span = (id: string, patch: Partial<Span> = {}): Span => ({
  id,
  name: id,
  kind: 'tool',
  start: 0,
  end: 10,
  status: 'ok',
  ...patch,
})

const trace = (spans: Span[], patch: Partial<Trace> = {}): Trace => ({
  id: 't',
  name: 't',
  spans,
  ...patch,
})

test('duration is max end relative to zero with no floor; errors count error spans', () => {
  const s = summarize(
    trace([
      span('a', { end: 0.4 }),
      span('b', { end: 0.2, status: 'error' }),
      span('c', { end: 0.3, status: 'error' }),
    ]),
  )
  assert.deepEqual(s.duration, { value: 0.4, source: 'recorded' })
  assert.deepEqual(s.errors, { value: 2, source: 'recorded' })
  assert.deepEqual(summarize(trace([])).duration, { value: 0, source: 'recorded' })
})

test('native trace tokens and cost are authoritative, including zero', () => {
  const t = trace([span('l', { kind: 'llm', tokens: 999, costUsd: 9 })], { tokens: 0, costUsd: 0 })
  const s = summarize(t, 100)
  assert.deepEqual(s.tokens, { value: 0, source: 'recorded' })
  assert.deepEqual(s.cost, { value: 0, source: 'recorded' })
})

test('sums recorded per-call fields when native totals are absent', () => {
  const t = trace([
    span('a', { kind: 'llm', tokens: 100, costUsd: 0.1 }),
    span('b', { kind: 'llm', tokens: 50, costUsd: 0.05 }),
    span('c', { kind: 'tool', tokens: 25, costUsd: 0.01 }),
  ])
  const s = summarize(t, 5)
  assert.deepEqual(s.tokens, { value: 175, source: 'recorded' })
  assert.deepEqual(s.cost, { value: 0.16, source: 'recorded' })
})

test('skips ancestors when descendants report the same metric and flags ambiguity partial', () => {
  const t = trace([
    span('root', { kind: 'llm', tokens: 1000, costUsd: 1 }),
    span('mid', { kind: 'llm', parentId: 'root', tokens: 400, costUsd: 0.4 }),
    span('leaf', { kind: 'tool', parentId: 'mid', tokens: 100, costUsd: 0.1 }),
  ])
  const s = summarize(t)
  assert.deepEqual(s.tokens, { value: 100, source: 'partial' })
  assert.deepEqual(s.cost, { value: 0.1, source: 'partial' })
})

test('keeps an ancestor value when no descendant reports that metric', () => {
  const t = trace([
    span('root', { kind: 'llm', tokens: 100 }),
    span('child', { kind: 'tool', parentId: 'root' }),
  ])
  assert.deepEqual(summarize(t).tokens, { value: 100, source: 'recorded' })
})

test('marks partial when an llm lacks the metric field', () => {
  const t = trace([
    span('a', { kind: 'llm', tokens: 100, costUsd: 0.02 }),
    span('b', { kind: 'llm' }),
  ])
  const s = summarize(t)
  assert.deepEqual(s.tokens, { value: 100, source: 'partial' })
  assert.deepEqual(s.cost, { value: 0.02, source: 'partial' })
})

test('marks tokens partial for included tokensPartial spans with tokens', () => {
  const t = trace([span('a', { kind: 'llm', tokens: 100, tokensPartial: true })])
  assert.deepEqual(summarize(t).tokens, { value: 100, source: 'partial' })
  const ok = trace([span('a', { kind: 'llm', tokens: 100, tokensPartial: false })])
  assert.deepEqual(summarize(ok).tokens, { value: 100, source: 'recorded' })
})

test('reports missing when no span samples the metric', () => {
  const t = trace([span('a', { kind: 'llm' })])
  const s = summarize(t, 2)
  assert.deepEqual(s.tokens, { source: 'missing' })
  assert.deepEqual(s.cost, { source: 'missing' })
})

test('estimates cost from rate only without any reported cost and with complete tokens', () => {
  const complete = trace([span('a', { kind: 'llm', tokens: 2_000_000 })])
  assert.deepEqual(summarize(complete, 1.5).cost, { value: 3, source: 'estimated' })

  const nativeTokens = trace([span('a', { kind: 'llm' })], { tokens: 1_000_000 })
  assert.deepEqual(summarize(nativeTokens, 2).cost, { value: 2, source: 'estimated' })

  const reportedZero = trace([span('a', { kind: 'tool', costUsd: 0, tokens: 1_000_000 })])
  assert.deepEqual(summarize(reportedZero, 2).cost, { value: 0, source: 'recorded' })

  const partialTokens = trace([span('a', { kind: 'llm', tokens: 100 }), span('b', { kind: 'llm' })])
  assert.deepEqual(summarize(partialTokens, 2).cost, { source: 'missing' })

  const zeroRate = trace([span('a', { kind: 'llm', tokens: 100 })])
  assert.deepEqual(summarize(zeroRate, 0).cost, { value: 0, source: 'estimated' })
})

test('delta computes candidate minus baseline with clean percent and no zero-baseline percent', () => {
  assert.deepEqual(delta({ value: 10, source: 'recorded' }, { value: 15, source: 'recorded' }), {
    absolute: 5,
    percent: 50,
  })
  assert.deepEqual(delta({ value: 20, source: 'recorded' }, { value: 10, source: 'recorded' }), {
    absolute: -10,
    percent: -50,
  })
  assert.deepEqual(delta({ value: 0, source: 'recorded' }, { value: 5, source: 'recorded' }), {
    absolute: 5,
  })
  assert.deepEqual(delta({ value: 0, source: 'recorded' }, { value: 0, source: 'recorded' }), {
    absolute: 0,
  })
  assert.deepEqual(delta({ value: 0.1, source: 'recorded' }, { value: 0.3, source: 'recorded' }), {
    absolute: 0.2,
    percent: 200,
  })
  assert.deepEqual(delta({ value: 10, source: 'estimated' }, { value: 12, source: 'recorded' }), {
    absolute: 2,
    percent: 20,
  })
})

test('delta omits results for partial, missing, or invalid readings', () => {
  assert.deepEqual(delta({ value: 10, source: 'partial' }, { value: 12, source: 'recorded' }), {})
  assert.deepEqual(delta({ value: 10, source: 'recorded' }, { source: 'missing' }), {})
  assert.deepEqual(
    delta({ value: Number.NaN, source: 'recorded' }, { value: 1, source: 'recorded' }),
    {},
  )
  assert.deepEqual(
    delta({ value: 1, source: 'recorded' }, { value: Infinity, source: 'recorded' }),
    {},
  )
})

test('formatMetric formats durations including zero and sub-millisecond values', () => {
  assert.equal(formatMetric('duration', 14800), '14.80 s')
  assert.equal(formatMetric('duration', 0), '0 ms')
  assert.equal(formatMetric('duration', 0.5), '500 µs')
  assert.equal(formatMetric('duration', 0.05), '50 µs')
  assert.equal(formatMetric('duration', 0.00004), '0.04 µs')
  assert.equal(formatMetric('duration', 14.8), '15 ms')
  assert.equal(formatMetric('duration', 999.6), '1.00 s')
})

test('formatMetric formats tokens, errors, and costs with precision', () => {
  assert.equal(formatMetric('tokens', 2228), '2,228')
  assert.equal(formatMetric('tokens', 1), '1')
  assert.equal(formatMetric('tokens', 0), '0')
  assert.equal(formatMetric('errors', 1), '1')
  assert.equal(formatMetric('errors', 1234), '1,234')
  assert.equal(formatMetric('cost', 0.0168), '$0.0168')
  assert.equal(formatMetric('cost', 0), '$0')
  assert.equal(formatMetric('cost', 0.5), '$0.50')
  assert.equal(formatMetric('cost', 1.2), '$1.20')
  assert.equal(formatMetric('cost', 0.0001), '$0.0001')
  assert.equal(formatMetric('cost', 0.00001234), '$0.00001234')
  assert.equal(formatMetric('cost', 0.0000004), '$0.0000004')
})

test('formatMetric shows nonnegative values only and handles invalid input', () => {
  assert.equal(formatMetric('duration', -5), '0 ms')
  assert.equal(formatMetric('tokens', -10), '0')
  assert.equal(formatMetric('cost', -0.5), '$0')
  assert.equal(formatMetric('errors', Number.NaN), '—')
  assert.equal(formatMetric('duration', Infinity), '—')
  assert.equal(formatMetric('cost', Number.NaN), '—')
})
