import type { Metric, Pair, Stats, Reading } from './comparisonTypes.ts'
import { delta, formatMetric } from './metrics.ts'

const rows: [Metric, string][] = [
  ['duration', 'Elapsed'],
  ['tokens', 'Tokens'],
  ['cost', 'Cost'],
  ['errors', 'Errors'],
]

const states = ['partial', 'missing', 'estimated'] as const

export function report(a: Stats, b: Stats, pairs: Pair[]): string {
  const table = rows.map(([metric, label]) => {
    const d = delta(a[metric], b[metric])
    const show = (r: Reading) =>
      r.value === undefined
        ? '—'
        : formatMetric(metric, r.value) + (r.source === 'recorded' ? '' : ' (' + r.source + ')')
    const signed =
      d.absolute === undefined
        ? '—'
        : (d.absolute < 0 ? '-' : d.absolute > 0 ? '+' : '') +
          formatMetric(metric, Math.abs(d.absolute))
    const p = d.percent === undefined ? undefined : Math.round(d.percent * 10) / 10
    const pct = p === undefined ? '—' : (p > 0 ? '+' : '') + p.toFixed(1) + '%'
    return `| ${label} | ${show(a[metric])} | ${show(b[metric])} | ${signed} | ${pct} |`
  })
  const quality = (s: Stats) =>
    states.map((st) => `${rows.filter(([m]) => s[m].source === st).length} ${st}`).join(', ')
  const counts = (['fixed', 'regressed', 'added', 'removed'] as const)
    .map((c) => `${pairs.filter((p) => p.change === c).length} ${c}`)
    .join(', ')
  return [
    '## Trace Theater comparison',
    '',
    '| Metric | Baseline | Candidate | Δ | Δ% |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...table,
    '',
    `Spans · ${counts}`,
    ...(states.some((st) => [...Object.values(a), ...Object.values(b)].some((r) => r.source === st))
      ? ['', `Baseline · ${quality(a)}`, '', `Candidate · ${quality(b)}`]
      : []),
    '',
    'Changes are candidate minus baseline. [Trace Theater](https://imnatann.github.io/trace-theater/#compare)',
    '',
  ].join('\n')
}
