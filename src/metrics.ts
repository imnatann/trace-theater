import type { Span, Trace } from './types.ts'
import type { Metric, Reading, Stats } from './comparisonTypes.ts'

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

const clean = (n: number) => {
  const c = Number(n.toPrecision(12))
  return Object.is(c, -0) ? 0 : c
}

interface Tally {
  value?: number
  samples: number
  partial: boolean
}

// Sums a per-call field across spans. An ancestor reporting the same field as a
// descendant is treated as an ambiguous aggregate: skipped and flagged partial.
function tally(spans: Span[], field: 'tokens' | 'costUsd'): Tally {
  const byId = new Map<string, Span>()
  for (const s of spans) byId.set(s.id, s)

  const covered = new Set<string>()
  for (const s of spans) {
    if (!finite(s[field])) continue
    const seen = new Set<string>([s.id])
    let p = s.parentId
    while (p && !seen.has(p) && byId.has(p)) {
      seen.add(p)
      covered.add(p)
      p = byId.get(p)!.parentId
    }
  }

  let sum = 0
  let samples = 0
  let partial = false
  for (const s of spans) {
    if (!finite(s[field])) {
      if (s.kind === 'llm') partial = true
      continue
    }
    if (covered.has(s.id)) {
      partial = true
      continue
    }
    sum += s[field]!
    samples++
    if (field === 'tokens' && s.tokensPartial === true && s.tokens !== undefined) partial = true
  }
  if (!Number.isFinite(sum) || (field === 'tokens' && !Number.isSafeInteger(sum)))
    return { samples: 0, partial: false }
  if (samples === 0) return { samples, partial: false }
  return { value: field === 'tokens' ? sum : clean(sum), samples, partial }
}

function tokensOf(trace: Trace): Reading {
  if (finite(trace.tokens)) return { value: trace.tokens, source: 'recorded' }
  const t = tally(trace.spans, 'tokens')
  if (t.samples === 0) return { source: 'missing' }
  return { value: t.value, source: t.partial ? 'partial' : 'recorded' }
}

function costOf(trace: Trace, rate: number | undefined, tokens: Reading): Reading {
  if (finite(trace.costUsd)) return { value: trace.costUsd, source: 'recorded' }
  const t = tally(trace.spans, 'costUsd')
  if (t.samples > 0) return { value: t.value, source: t.partial ? 'partial' : 'recorded' }
  if (finite(rate) && rate >= 0 && tokens.source === 'recorded' && finite(tokens.value)) {
    return { value: clean(tokens.value * (rate / 1e6)), source: 'estimated' }
  }
  return { source: 'missing' }
}

export function summarize(trace: Trace, rate?: number): Stats {
  let end = 0
  let errors = 0
  for (const s of trace.spans) {
    if (finite(s.end) && s.end > end) end = s.end
    if (s.status === 'error') errors++
  }
  const tokens = tokensOf(trace)
  return {
    duration: { value: end, source: 'recorded' },
    tokens,
    cost: costOf(trace, rate, tokens),
    errors: { value: errors, source: 'recorded' },
  }
}

export function delta(a: Reading, b: Reading): { absolute?: number; percent?: number } {
  const usable = (r: Reading) => finite(r.value) && r.source !== 'partial' && r.source !== 'missing'
  if (!usable(a) || !usable(b)) return {}
  const base = a.value!
  const absolute = clean(b.value! - base)
  if (base === 0) return { absolute }
  return { absolute, percent: clean(((b.value! - base) / base) * 100) }
}

function formatDuration(ms: number): string {
  if (ms === 0) return '0 ms'
  if (ms < 1) {
    const us = ms * 1000
    return `${us < 0.1 ? +us.toPrecision(2) : +us.toFixed(1)} µs`
  }
  if (ms < 999.5) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

function formatCost(v: number): string {
  if (v === 0) return '$0'
  let decimals: number
  if (v >= 0.0001) decimals = 4
  else decimals = Math.min(12, Math.max(6, Math.ceil(-Math.log10(v)) + 3))
  const [int, frac = ''] = v.toFixed(decimals).split('.')
  const trimmed = frac.replace(/0+$/, '').padEnd(2, '0')
  const out = `${int}.${trimmed}`
  return /^0\.0+$/.test(out) ? `$${v.toExponential(2)}` : `$${out}`
}

export function formatMetric(metric: Metric, n: number): string {
  if (!Number.isFinite(n)) return '—'
  const v = Math.max(0, n)
  switch (metric) {
    case 'duration':
      return formatDuration(v)
    case 'tokens':
    case 'errors':
      return Math.round(v).toLocaleString('en-US')
    case 'cost':
      return formatCost(v)
    default:
      return '—'
  }
}
