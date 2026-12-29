import { AlertCircle, ArrowRight, Clock, DollarSign, Hash } from 'lucide-react'
import type { Metric, Reading, Stats } from './comparisonTypes'
import { delta, formatMetric } from './metrics'
import './metric-strip.css'

const METRICS: { key: Metric; label: string; Icon: typeof Clock }[] = [
  { key: 'duration', label: 'Duration', Icon: Clock },
  { key: 'tokens', label: 'Tokens', Icon: Hash },
  { key: 'cost', label: 'Cost', Icon: DollarSign },
  { key: 'errors', label: 'Errors', Icon: AlertCircle },
]

const sign = (n: number, text: string) => (n > 0 ? `+${text}` : n < 0 ? `−${text}` : text)

function percentText(n: number): string {
  const abs = Math.abs(n)
  return `${abs < 0.05 ? '<0.1' : +abs.toFixed(1)}%`
}

function Value({ metric, reading }: { metric: Metric; reading: Reading }) {
  if (reading.source === 'missing' || reading.value === undefined)
    return <strong className="mVal missing">—</strong>
  return <strong className="mVal">{formatMetric(metric, reading.value)}</strong>
}

export function MetricStrip({ a, b }: { a: Stats; b: Stats }) {
  return (
    <section className="mStrip" aria-label="Metric comparison">
      {METRICS.map(({ key, label, Icon }) => {
        const ra = a[key]
        const rb = b[key]
        const { absolute, percent } = delta(ra, rb)
        const pct = key === 'errors' ? undefined : percent
        const trend =
          absolute === undefined || absolute === 0 ? 'flat' : absolute < 0 ? 'down' : 'up'

        let deltaText = '—'
        if (absolute === 0 && (pct === undefined || pct === 0)) {
          deltaText = '0'
        } else {
          const parts: string[] = []
          if (absolute !== undefined && absolute !== 0)
            parts.push(sign(absolute, formatMetric(key, Math.abs(absolute))))
          if (pct !== undefined && pct !== 0) parts.push(sign(absolute ?? pct, percentText(pct)))
          if (parts.length) deltaText = parts.join(' · ')
        }

        return (
          <div key={key} className="mTile" data-metric={key}>
            <div className="mHead">
              <span className="mTitle">
                <Icon size={14} strokeWidth={2} aria-hidden />
                {label}
              </span>
              <span className="mTags">
                {ra.source !== 'recorded' && <em className={`mTag ${ra.source}`}>A {ra.source}</em>}
                {rb.source !== 'recorded' && <em className={`mTag ${rb.source}`}>B {rb.source}</em>}
              </span>
            </div>
            <div className="mVals">
              <div className="mCell">
                <span className="mSide a">A</span>
                <Value metric={key} reading={ra} />
              </div>
              <ArrowRight className="mArrow" size={15} strokeWidth={1.75} aria-hidden />
              <div className="mCell">
                <span className="mSide b">B</span>
                <Value metric={key} reading={rb} />
              </div>
            </div>
            <div className={`mDelta ${trend}`} data-trend={trend}>
              {deltaText}
            </div>
          </div>
        )
      })}
    </section>
  )
}
