import { memo, useId, useMemo, useState, type CSSProperties } from 'react'
import {
  Activity,
  ChartNoAxesColumn,
  Clock3,
  Repeat2,
  TriangleAlert,
  Coins,
  Terminal,
  AudioLines,
  X,
} from 'lucide-react'
import type { Summary } from './data'

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, notation: 'compact' })
  .format
const count = new Intl.NumberFormat('en-US').format
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format
const percent = (n: number, t: number) =>
  t ? ((n * 100) / t).toFixed(1).replace(/\.0$/, '') + '%' : '—'
const time = (ms: number) =>
  ms >= 36e5
    ? Math.floor(ms / 36e5) + 'h ' + Math.floor((ms / 6e4) % 60) + 'm'
    : ms >= 6e4
      ? Math.floor(ms / 6e4) + 'm ' + Math.floor((ms / 1000) % 60) + 's'
      : ms >= 1000
        ? +(ms / 1000).toFixed(1) + 's'
        : Math.round(ms) + 'ms'
const fields = {
  tokens: { name: 'Total tokens', icon: Coins, format, read: (s: Summary) => s.tokens },
  active: { name: 'Active time', icon: Clock3, format: time, read: (s: Summary) => s.active },
  tools: {
    name: 'Total tool time',
    icon: Clock3,
    format: time,
    read: (s: Summary) => s.tools.reduce((n, t) => n + t.ms, 0),
  },
  calls: { name: 'Tool calls', icon: Terminal, format: count, read: (s: Summary) => s.calls },
  errors: {
    name: 'Tool errors',
    icon: TriangleAlert,
    format: count,
    read: (s: Summary) => s.errors,
  },
  repeats: {
    name: 'Repeated calls',
    icon: Repeat2,
    format: count,
    read: (s: Summary) => s.repeats,
  },
}
type Field = keyof typeof fields
type Props = {
  rows: Summary[]
  days: number
  until: number
  tools?: boolean
  pinned: number | null
  pin: (v: number | null) => void
}
export function dayKey(ms: number) {
  const d = new Date(ms)
  return d.setHours(0, 0, 0, 0)
}
function series(rows: Summary[], days: number, until: number) {
  const labels = Array.from({ length: days }, (_, i) => {
    const d = new Date(dayKey(until))
    return d.setDate(d.getDate() - days + 1 + i)
  })
  const slots = new Map(labels.map((key, i) => [key, i]))
  const values = Object.fromEntries(
    Object.keys(fields).map((f) => [f, new Array(days).fill(0)]),
  ) as Record<Field, number[]>
  for (const s of rows) {
    const ix = slots.get(dayKey(s.started))
    if (ix === undefined) continue
    for (const f of Object.keys(fields) as Field[]) values[f][ix] += fields[f].read(s)
  }
  return { labels, values }
}

// Monotone cubic Hermite interpolation through the daily samples. No invented overshoots.
function contour(v: number[], depth: number) {
  const n = v.length - 1,
    step = 1000 / n,
    faded = 1 - depth
  const round = (v: number) => +v.toFixed(2)
  const x = (i: number) => round(i * step + depth * 68 * (i / n - 0.24))
  const ys = v.map((a) => round(176 - 132 * a * faded ** 1.35 + depth * 7))
  const slopes = ys.map((y, i) => {
    const a = y - ys[i - 1],
      b = ys[i + 1] - y
    return i === 0 ? b : i === n ? a : a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  })
  let d = 'M' + x(0) + ' ' + ys[0]
  for (let i = 1; i <= n; i++)
    d +=
      'C' +
      x(i - 2 / 3) +
      ' ' +
      round(ys[i - 1] + slopes[i - 1] / 3) +
      ' ' +
      x(i - 1 / 3) +
      ' ' +
      round(ys[i] - slopes[i] / 3) +
      ' ' +
      x(i) +
      ' ' +
      ys[i]
  return d
}
function Mini({ values }: { values: number[] }) {
  const stride = Math.ceil(values.length / 24)
  const totals = Array.from({ length: Math.ceil(values.length / stride) }, (_, i) =>
    values.slice(stride * i, stride * (i + 1)).reduce((a, b) => a + b, 0),
  )
  const max = Math.max(...totals, 1)
  return (
    <svg className="sg-mini" viewBox="0 0 76 30" preserveAspectRatio="none" aria-hidden="true">
      {totals.map((n, i) => {
        const h = Math.max(2, (n / max) * 27)
        return (
          <rect
            key={i}
            x={(i * 76) / totals.length}
            y={29 - h}
            width={(76 / totals.length) * 0.66}
            height={h}
            rx=".75"
            fill="currentColor"
            opacity={0.38 + (0.62 * n) / max}
          />
        )
      })}
    </svg>
  )
}
const Wave = memo(function Wave({ samples, bars }: { samples: number[]; bars: boolean }) {
  const uid = useId().replace(/[^a-z0-9]/gi, '')
  const paths = useMemo(
    () =>
      Array.from({ length: samples.length > 95 ? 12 : 34 }, (_, i) => {
        const t = i / (samples.length > 95 ? 12 : 34)
        return { d: contour(samples, t), t }
      }),
    [samples],
  )
  const dx = 1000 / (samples.length - 1)
  return (
    <svg className="sg-svg" viewBox="0 0 1000 190" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={'fill' + uid} x2="0" y2="1">
          <stop stopColor="var(--hot)" stopOpacity=".67" />
          <stop offset=".54" stopColor="var(--ember)" stopOpacity=".30" />
          <stop offset="1" stopColor="var(--ember)" stopOpacity=".025" />
        </linearGradient>
        <linearGradient
          id={'edge' + uid}
          x2="0"
          y2="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(0 38) scale(1 140)"
        >
          <stop stopColor="var(--crest)" />
          <stop offset=".4" stopColor="var(--hot)" />
          <stop offset="1" stopColor="var(--ember)" />
        </linearGradient>
      </defs>
      {[44, 88, 132, 176].map((y) => (
        <path
          key={y}
          d={'M0 ' + y + 'h1000'}
          stroke="currentColor"
          opacity=".13"
          strokeDasharray="2 5"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {samples.map(
        (n, i) =>
          i % Math.ceil(samples.length / 18) === 0 && (
            <path
              key={i}
              d={'M' + i * dx + ' 12V182'}
              stroke="currentColor"
              strokeDasharray="1 4"
              opacity=".15"
              vectorEffect="non-scaling-stroke"
            />
          ),
      )}
      {bars ? (
        samples.map((n, i) => (
          <g key={i}>
            <rect
              x={Math.max(0, i * dx - dx * 0.31)}
              width={dx * (i === 0 || i === samples.length - 1 ? 0.31 : 0.62)}
              y={176 - 132 * n}
              height={132 * n}
              rx={Math.min(3, dx / 8)}
              fill={'url(#fill' + uid + ')'}
            />
            {n > 0 && (
              <path
                d={
                  'M' +
                  Math.max(0, i * dx - dx * 0.31) +
                  ' ' +
                  (176 - n * 132) +
                  'h' +
                  dx * (i === 0 || i === samples.length - 1 ? 0.31 : 0.62)
                }
                stroke="var(--hot)"
                strokeWidth="3"
              />
            )}
          </g>
        ))
      ) : (
        <>
          <path d={paths[0].d + 'V184H0Z'} fill={'url(#fill' + uid + ')'} />
          {paths.slice(1).map(({ d, t }, i) => (
            <path
              key={i}
              fill="none"
              d={d}
              stroke={'url(#edge' + uid + ')'}
              strokeWidth={0.85}
              opacity={0.82 * (1 - t) ** 0.7}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path
            d={paths[0].d}
            fill="none"
            stroke="var(--hot)"
            strokeWidth="6"
            opacity=".32"
            style={{ filter: 'blur(6px)' }}
          />
          <path
            d={paths[0].d}
            fill="none"
            stroke={'url(#edge' + uid + ')'}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
    </svg>
  )
})
export function Signal({ rows, days, until, tools = false, pinned, pin }: Props) {
  const keys: Field[] = tools
    ? ['tools', 'calls', 'errors', 'repeats']
    : ['tokens', 'active', 'calls', 'errors']
  const [field, set] = useState<Field>(keys[0])
  const [bars, toggle] = useState(false)
  const [hover, move] = useState<number | null>(null)
  const { labels, values } = useMemo(() => series(rows, days, until), [rows, days, until])
  const counts = values[field]
  const top = Math.max(...counts)
  const samples = useMemo(() => counts.map((n) => (top ? n / top : 0)), [counts, top])
  const pinnedIx = pinned === null ? -1 : labels.indexOf(pinned)
  const ix =
    hover !== null && hover < days
      ? hover
      : pinnedIx !== -1
        ? pinnedIx
        : top > 0
          ? counts.indexOf(top)
          : days - 1
  const ratio = ix / (days - 1),
    x = ratio * 100,
    y = (176 - 132 * samples[ix]) / 1.9
  const fieldInfo = fields[field],
    total = (key: Field) => values[key].reduce((a, b) => a + b, 0)
  const selected = rows.filter((s) => dayKey(s.started) === labels[ix])
  const dayTools = selected.flatMap((s) => s.tools)
  const measured = dayTools.reduce((n, t) => n + t.measured, 0)
  const volume = values.calls[ix]
  const peak = hover === null && pinnedIx === -1 && top > 0
  const details: Record<Field, string> = {
    tokens: counts[ix]
      ? percent(
          selected.reduce((n, s) => n + s.cacheRead, 0),
          counts[ix],
        ) + ' cache reads'
      : 'No tokens recorded',
    calls: new Set(dayTools.map((t) => t.name)).size + ' distinct tools',
    tools: counts[ix]
      ? percent(measured, counts[ix]) +
        ' measured · ' +
        percent(counts[ix] - measured, counts[ix]) +
        ' inferred'
      : 'No timed calls',
    active: count(selected.length) + ' sessions started',
    errors: volume ? percent(counts[ix], volume) + ' of tool calls' : 'No calls',
    repeats: volume ? percent(counts[ix], volume) + ' of tool calls' : 'No calls',
  }
  const number = fieldInfo.format(counts[ix])
  const style = { '--x': x + '%', '--y': y + '%' } as CSSProperties
  function point(clientX: number, el: HTMLElement) {
    const bounds = el.getBoundingClientRect()
    return Math.max(
      0,
      Math.min(days - 1, Math.round(((clientX - bounds.left) / bounds.width) * (days - 1))),
    )
  }
  const mark = (i: number) => pin(labels[i] === pinned ? null : labels[i])
  return (
    <section className={'tt-hero sg tone' + keys.indexOf(field)} aria-label="Daily activity">
      <div className="sg-body">
        <div className="sg-summary">
          <div className="sg-label">
            <AudioLines size={17} />
            {peak ? 'Peak' : 'Daily'} {fieldInfo.name.replace('Total ', '').toLowerCase()}
          </div>
          <div
            className="sg-value"
            title={
              count(Math.round(counts[ix])) + (field === 'tools' || field === 'active' ? ' ms' : '')
            }
            key={field}
          >
            {number.split(/([a-zA-Z]+)/).map((v, i) => (i % 2 ? <em key={i}>{v}</em> : v))}
          </div>
          <div className="sg-caption">{details[field]}</div>
          <div className="sg-style">
            <button title="Waveform" aria-pressed={!bars} onClick={() => toggle(false)}>
              <Activity size={16} />
              Wave
            </button>
            <button title="Bar chart" aria-pressed={bars} onClick={() => toggle(true)}>
              <ChartNoAxesColumn size={16} />
              Bars
            </button>
          </div>
        </div>
        <div className="sg-track">
          <div
            className="sg-plot"
            style={style}
            tabIndex={0}
            role="slider"
            title="Select a day to filter the results below"
            aria-label={'Daily ' + fieldInfo.name + '. Select a day to filter the results below.'}
            aria-valuemin={1}
            aria-valuemax={days}
            aria-valuenow={ix + 1}
            aria-valuetext={date(labels[ix]) + ' ' + fieldInfo.format(counts[ix])}
            onPointerMove={(e) => {
              if (e.pointerType !== 'touch') move(point(e.clientX, e.currentTarget))
            }}
            onPointerLeave={() => move(null)}
            onBlur={() => move(null)}
            onClick={(e) => mark(point(e.clientX, e.currentTarget))}
            onKeyDown={(e) => {
              const key = e.key
              if (
                ![
                  'ArrowLeft',
                  'ArrowRight',
                  'ArrowUp',
                  'ArrowDown',
                  'Home',
                  'End',
                  'Enter',
                  ' ',
                  'Escape',
                ].includes(key)
              )
                return
              e.preventDefault()
              if (key === 'Enter' || key === ' ') mark(ix)
              else if (key === 'Escape') {
                pin(null)
                move(null)
              } else
                move(
                  key === 'Home'
                    ? 0
                    : key === 'End'
                      ? days - 1
                      : Math.max(
                          0,
                          Math.min(
                            days - 1,
                            ix + (['ArrowLeft', 'ArrowDown'].includes(key) ? -1 : 1),
                          ),
                        ),
                )
            }}
          >
            <Wave samples={samples} bars={bars} />
            <div className="sg-cursor" />
            <span className="sg-bead" />
            <div className="sg-tip" style={{ transform: 'translate(' + -100 * ratio + '%,-100%)' }}>
              {date(labels[ix])}
              {total(field) > 0 && <strong>{percent(counts[ix], total(field))} of total</strong>}
            </div>
          </div>
          <div className="sg-dates">
            {Array.from({ length: 7 }, (_, index) => {
              const n = Math.round((index * (days - 1)) / 6)
              return (
                <span key={index} style={{ left: (100 * n) / (days - 1) + '%' }}>
                  {date(labels[n])}
                </span>
              )
            })}
          </div>
        </div>
      </div>
      <div className="sg-switch tt-stats">
        {keys.map((f, i) => {
          const { name, icon: Icon, format } = fields[f]
          return (
            <button
              key={f}
              aria-pressed={field === f}
              onClick={() => set(f)}
              className={'tone' + i}
            >
              <span>
                <Icon size={15} />
                {name}
              </span>
              <b>{format(total(f))}</b>
              <Mini values={values[f]} />
            </button>
          )
        })}
      </div>
      {pinnedIx >= 0 && (
        <div className="sg-filter">
          Showing {date(labels[pinnedIx])} below
          <button onClick={() => pin(null)}>
            Clear day <X size={13} />
          </button>
        </div>
      )}
    </section>
  )
}
