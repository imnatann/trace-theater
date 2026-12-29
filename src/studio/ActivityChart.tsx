import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { Summary } from './data'
import './chart.css'

const CHART_HEIGHT = 225
const TOOLTIP_WIDTH = 184

type SeriesKey = 'fresh' | 'read' | 'write'

interface DayPoint {
  date: Date
  fresh: number
  cacheRead: number
  cacheWrite: number
}

interface Layout {
  width: number
  height: number
  left: number
  top: number
  right: number
  bottom: number
  plotW: number
  plotH: number
  compact: boolean
}

interface ChartGeometry {
  xs: number[]
  layers: Array<{
    key: SeriesKey
    areaPath: string
    strokePath: string
    topValues: number[]
  }>
  ticks: number[]
  scaleMax: number
}

const SERIES: ReadonlyArray<{ key: SeriesKey; label: string }> = [
  { key: 'fresh', label: 'Fresh' },
  { key: 'read', label: 'Cache read' },
  { key: 'write', label: 'Cache write' },
]

// Bottom-to-top stacking order.
const STACK_ORDER: readonly SeriesKey[] = ['write', 'read', 'fresh']

const AXIS_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const TOOLTIP_DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})
const EXACT_NUMBER = new Intl.NumberFormat('en-US')

function pickValue(point: DayPoint, key: SeriesKey): number {
  if (key === 'fresh') return point.fresh
  if (key === 'read') return point.cacheRead
  return point.cacheWrite
}

function buildPoints(sessions: Summary[], days: number, until: number): DayPoint[] {
  const dayCount = Math.max(1, Math.min(365, Math.floor(days) || 1))
  const end = new Date(until)
  const endMidnight = new Date(end.getFullYear(), end.getMonth(), end.getDate())

  const points: DayPoint[] = []
  const byDay = new Map<number, DayPoint>()

  for (let offset = dayCount - 1; offset >= 0; offset--) {
    const date = new Date(endMidnight)
    date.setDate(endMidnight.getDate() - offset)
    const point: DayPoint = { date, fresh: 0, cacheRead: 0, cacheWrite: 0 }
    points.push(point)
    byDay.set(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()), point)
  }

  const rangeStart = points[0].date.getTime()

  for (const session of sessions) {
    if (
      !Number.isFinite(session.started) ||
      session.started < rangeStart ||
      session.started > until
    )
      continue
    const started = new Date(session.started)
    const point = byDay.get(Date.UTC(started.getFullYear(), started.getMonth(), started.getDate()))
    if (!point) continue

    const cacheRead = Math.max(0, Number(session.cacheRead) || 0)
    const cacheWrite = Math.max(0, Number(session.cacheWrite) || 0)
    const tokens = Math.max(0, Number(session.tokens) || 0)

    point.cacheRead += cacheRead
    point.cacheWrite += cacheWrite
    point.fresh += Math.max(0, tokens - cacheRead - cacheWrite)
  }

  return points
}

function monotoneSlopes(values: number[]): number[] {
  const n = values.length
  if (n === 0) return []
  if (n === 1) return [0]

  const deltas = new Array<number>(n - 1)
  for (let i = 0; i < n - 1; i++) deltas[i] = values[i + 1] - values[i]

  const slopes = new Array<number>(n)
  slopes[0] = deltas[0]
  slopes[n - 1] = deltas[n - 2]

  for (let i = 1; i < n - 1; i++) {
    const before = deltas[i - 1]
    const after = deltas[i]
    slopes[i] = before * after <= 0 ? 0 : (before + after) / 2
  }

  for (let i = 0; i < n - 1; i++) {
    const delta = deltas[i]
    if (delta === 0) {
      slopes[i] = 0
      slopes[i + 1] = 0
      continue
    }
    const a = slopes[i] / delta
    const b = slopes[i + 1] / delta
    const magnitude = Math.hypot(a, b)
    if (magnitude > 3) {
      const scale = 3 / magnitude
      slopes[i] = scale * a * delta
      slopes[i + 1] = scale * b * delta
    }
  }

  return slopes
}

function niceScale(max: number): { max: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { max: 1, ticks: [0] }

  const rough = Math.max(max / 4, 1)
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)))
  const residual = rough / magnitude
  const factor =
    residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10
  const step = factor * magnitude
  const top = Math.ceil(max / step) * step

  const ticks: number[] = []
  for (let value = 0; value <= top + step * 0.5; value += step) {
    ticks.push(Math.round(value * 1e6) / 1e6)
  }
  return { max: top, ticks }
}

function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0'
  const abs = Math.abs(value)
  const trim = (number: number, digits: number) => Number(number.toFixed(digits)).toString()
  if (abs >= 1_000_000_000) return `${trim(value / 1_000_000_000, 2)}B`
  if (abs >= 1_000_000) return `${trim(value / 1_000_000, 2)}M`
  if (abs >= 1_000) return `${trim(value / 1_000, 1)}k`
  return trim(value, abs < 10 ? 1 : 0)
}

function makeLayout(width: number): Layout {
  const compact = width < 560
  const left = compact ? 38 : 48
  const right = width - (compact ? 10 : 14)
  const top = compact ? 36 : 34
  const bottom = CHART_HEIGHT - (compact ? 24 : 26)
  return {
    width,
    height: CHART_HEIGHT,
    left,
    top,
    right,
    bottom,
    plotW: Math.max(1, right - left),
    plotH: Math.max(1, bottom - top),
    compact,
  }
}

function selectTickIndices(count: number, maxTicks: number): number[] {
  const tickCount = Math.max(1, Math.min(count, maxTicks))
  if (count <= 1 || tickCount === 1) return [0]

  const indices = new Set<number>()
  for (let i = 0; i < tickCount; i++) {
    indices.add(Math.round((i * (count - 1)) / (tickCount - 1)))
  }
  return Array.from(indices).sort((a, b) => a - b)
}

function buildGeometry(
  points: DayPoint[],
  hidden: Record<SeriesKey, boolean>,
  layout: Layout,
): ChartGeometry {
  const n = points.length
  const keys = STACK_ORDER.filter((key) => !hidden[key])
  const dx = n > 1 ? layout.plotW / (n - 1) : 0
  const xs = points.map((_, index) =>
    n <= 1 ? layout.left + layout.plotW / 2 : layout.left + (index * layout.plotW) / (n - 1),
  )

  const layerValues = keys.map((key) => points.map((point) => pickValue(point, key)))
  const layerSlopes = layerValues.map(monotoneSlopes)

  const boundaries: number[][] = [new Array<number>(n).fill(0)]
  const boundarySlopes: number[][] = [new Array<number>(n).fill(0)]

  for (let layerIndex = 0; layerIndex < keys.length; layerIndex++) {
    boundaries.push(boundaries[layerIndex].map((value, i) => value + layerValues[layerIndex][i]))
    boundarySlopes.push(
      boundarySlopes[layerIndex].map((value, i) => value + layerSlopes[layerIndex][i]),
    )
  }

  const topBoundary = boundaries[boundaries.length - 1]
  let maxValue = 0
  for (let i = 0; i < n; i++) {
    maxValue = Math.max(maxValue, topBoundary[i])
    if (i < n - 1) {
      maxValue = Math.max(
        maxValue,
        topBoundary[i] + boundarySlopes[boundaries.length - 1][i] / 3,
        topBoundary[i + 1] - boundarySlopes[boundaries.length - 1][i + 1] / 3,
      )
    }
  }

  const scale = niceScale(maxValue)
  const yAt = (value: number) => layout.bottom - (value / scale.max) * layout.plotH
  const coord = (value: number) => {
    const rounded = Math.round(value * 100) / 100
    return rounded === 0 ? '0' : String(rounded)
  }

  const topCurvePath = (boundaryIndex: number): string => {
    const y = coord(yAt(boundaries[boundaryIndex][0]))
    if (n === 1) {
      return `M${coord(layout.left)},${y} L${coord(layout.right)},${y}`
    }

    let path = `M${coord(xs[0])},${y}`
    for (let i = 0; i < n - 1; i++) {
      const x0 = xs[i]
      const x1 = xs[i + 1]
      const cp1y = yAt(boundaries[boundaryIndex][i] + boundarySlopes[boundaryIndex][i] / 3)
      const cp2y = yAt(boundaries[boundaryIndex][i + 1] - boundarySlopes[boundaryIndex][i + 1] / 3)
      const endY = yAt(boundaries[boundaryIndex][i + 1])
      path += ` C${coord(x0 + dx / 3)},${coord(cp1y)} ${coord(x1 - dx / 3)},${coord(cp2y)} ${coord(x1)},${coord(endY)}`
    }
    return path
  }

  const areaPath = (topIndex: number, bottomIndex: number): string => {
    if (n === 1) {
      const topY = coord(yAt(boundaries[topIndex][0]))
      const bottomY = coord(yAt(boundaries[bottomIndex][0]))
      return `M${coord(layout.left)},${topY} L${coord(layout.right)},${topY} L${coord(layout.right)},${bottomY} L${coord(layout.left)},${bottomY} Z`
    }

    let path = topCurvePath(topIndex)
    const last = n - 1
    path += ` L${coord(xs[last])},${coord(yAt(boundaries[bottomIndex][last]))}`

    if (bottomIndex === 0) {
      path += ` L${coord(xs[0])},${coord(yAt(0))} Z`
      return path
    }

    for (let i = n - 2; i >= 0; i--) {
      const x0 = xs[i]
      const x1 = xs[i + 1]
      const cp1y = yAt(boundaries[bottomIndex][i + 1] - boundarySlopes[bottomIndex][i + 1] / 3)
      const cp2y = yAt(boundaries[bottomIndex][i] + boundarySlopes[bottomIndex][i] / 3)
      const endY = yAt(boundaries[bottomIndex][i])
      path += ` C${coord(x1 - dx / 3)},${coord(cp1y)} ${coord(x0 + dx / 3)},${coord(cp2y)} ${coord(x0)},${coord(endY)}`
    }
    return `${path} Z`
  }

  return {
    xs,
    layers: keys.map((key, layerIndex) => ({
      key,
      areaPath: areaPath(layerIndex + 1, layerIndex),
      strokePath: topCurvePath(layerIndex + 1),
      topValues: boundaries[layerIndex + 1],
    })),
    ticks: scale.ticks,
    scaleMax: scale.max,
  }
}

export function ActivityChart({
  sessions,
  days,
  until,
}: {
  sessions: Summary[]
  days: number
  until: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const pointerFocusRef = useRef(false)
  const [width, setWidth] = useState(980)
  const [hidden, setHidden] = useState<Record<SeriesKey, boolean>>({
    fresh: false,
    read: false,
    write: false,
  })
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const chartId = `ac-${uid}`

  useEffect(() => {
    const element = wrapRef.current
    if (!element) return

    const measure = () => {
      const next = element.getBoundingClientRect().width
      if (next > 0) setWidth((previous) => (Math.abs(previous - next) > 0.5 ? next : previous))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const points = useMemo(() => buildPoints(sessions, days, until), [sessions, days, until])
  const n = points.length
  const layout = useMemo(() => makeLayout(width), [width])
  const geometry = useMemo(() => buildGeometry(points, hidden, layout), [points, hidden, layout])

  const maxTicks = width < 420 ? 3 : width < 640 ? 4 : width < 840 ? 5 : 6
  const dateLabels = useMemo(
    () =>
      selectTickIndices(n, maxTicks).map((index) => ({
        index,
        x: geometry.xs[index],
        anchor:
          n <= 1 || (index !== 0 && index !== n - 1) ? 'middle' : index === 0 ? 'start' : 'end',
        label: AXIS_DATE.format(points[index].date),
      })),
    [geometry.xs, maxTicks, n, points],
  )

  const safeActiveIndex = activeIndex === null ? null : Math.max(0, Math.min(n - 1, activeIndex))
  const activePoint = safeActiveIndex === null ? null : points[safeActiveIndex]
  const activeX = safeActiveIndex === null ? 0 : geometry.xs[safeActiveIndex]
  const activeTopValues =
    safeActiveIndex === null
      ? []
      : geometry.layers.map((layer) => layer.topValues[safeActiveIndex] ?? 0)

  const toggleSeries = (key: SeriesKey) => {
    setHidden((current) => ({ ...current, [key]: !current[key] }))
  }

  const indexFromClientX = (clientX: number): number => {
    const svg = svgRef.current
    if (!svg || n <= 1) return 0
    const rect = svg.getBoundingClientRect()
    if (rect.width <= 0) return 0
    const svgX = ((clientX - rect.left) / rect.width) * width
    const ratio = (svgX - layout.left) / layout.plotW
    return Math.max(0, Math.min(n - 1, Math.round(ratio * (n - 1))))
  }

  const handlePointerDown = (event: PointerEvent<SVGRectElement>) => {
    pointerFocusRef.current = true
    setActiveIndex(indexFromClientX(event.clientX))
    setTimeout(() => {
      pointerFocusRef.current = false
    }, 0)
  }

  const handlePointerLeave = (event: PointerEvent<SVGRectElement>) => {
    if (event.pointerType === 'mouse') setActiveIndex(null)
  }

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const last = n - 1
    const current = activeIndex === null ? last : Math.max(0, Math.min(last, activeIndex))
    let next: number | null = null

    if (event.key === 'ArrowLeft') next = Math.max(0, current - 1)
    else if (event.key === 'ArrowRight') next = Math.min(last, current + 1)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last

    if (next !== null) {
      event.preventDefault()
      setActiveIndex(next)
    } else if (event.key === 'Escape') {
      setActiveIndex(null)
    }
  }

  const handleFocus = () => {
    if (!pointerFocusRef.current) {
      setActiveIndex((current) => current ?? n - 1)
    }
  }

  const tooltipLeft = Math.min(
    Math.max(activeX, TOOLTIP_WIDTH / 2 + 4),
    Math.max(TOOLTIP_WIDTH / 2 + 4, width - TOOLTIP_WIDTH / 2 - 4),
  )

  const liveText = activePoint
    ? `${TOOLTIP_DATE.format(activePoint.date)}: Fresh ${EXACT_NUMBER.format(activePoint.fresh)}, Cache read ${EXACT_NUMBER.format(activePoint.cacheRead)}, Cache write ${EXACT_NUMBER.format(activePoint.cacheWrite)}`
    : ''

  return (
    <div ref={wrapRef} className={`activity-chart${layout.compact ? ' is-compact' : ''}`}>
      <div className="chart-legend" role="group" aria-label="Chart series">
        {SERIES.map((series) => {
          const visible = !hidden[series.key]
          return (
            <button
              key={series.key}
              type="button"
              className="legend-toggle"
              aria-pressed={visible}
              onClick={() => toggleSeries(series.key)}
            >
              <span className={`legend-swatch legend-swatch--${series.key}`} aria-hidden="true" />
              <span>{series.label}</span>
            </button>
          )
        })}
      </div>

      <svg
        ref={svgRef}
        className="activity-chart__svg"
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        width="100%"
        height={CHART_HEIGHT}
        role="img"
        aria-label={`Token activity over ${n} days, stacked by fresh, cache read, and cache write tokens. Use left and right arrow keys to inspect days.`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        onBlur={() => setActiveIndex(null)}
      >
        <defs>
          {SERIES.map((series) => (
            <linearGradient
              key={series.key}
              id={`${chartId}-grad-${series.key}`}
              x1="0"
              y1={layout.top}
              x2="0"
              y2={layout.bottom}
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" className={`grad-top--${series.key}`} stopOpacity="0.96" />
              <stop offset="52%" className={`grad-mid--${series.key}`} stopOpacity="0.92" />
              <stop offset="100%" className={`grad-bottom--${series.key}`} stopOpacity="0.86" />
            </linearGradient>
          ))}
          <pattern
            id={`${chartId}-hatch`}
            width="7"
            height="7"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-32)"
          >
            <line x1="0" y1="0" x2="0" y2="7" className="chart-hatch-line" />
          </pattern>
        </defs>

        <g className="chart-grid" aria-hidden="true">
          {geometry.ticks.map((tick) => {
            const y = layout.bottom - (tick / geometry.scaleMax) * layout.plotH
            return (
              <g key={tick}>
                <line
                  className="chart-grid-line"
                  x1={layout.left}
                  x2={layout.right}
                  y1={y}
                  y2={y}
                />
                <text
                  className="chart-axis-label"
                  x={layout.left - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                >
                  {formatTokens(tick)}
                </text>
              </g>
            )
          })}
        </g>

        <g aria-hidden="true">
          {geometry.layers.map((layer) => (
            <g key={layer.key}>
              <path
                className="chart-area"
                d={layer.areaPath}
                fill={`url(#${chartId}-grad-${layer.key})`}
              />
              <path
                className={`chart-area chart-area--hatch chart-area--${layer.key}`}
                d={layer.areaPath}
                fill={`url(#${chartId}-hatch)`}
              />
              <path className={`series-glow series-glow--${layer.key}`} d={layer.strokePath} />
              <path className={`series-stroke series-stroke--${layer.key}`} d={layer.strokePath} />
            </g>
          ))}
        </g>

        <g className="chart-x-axis" aria-hidden="true">
          {dateLabels.map((tick) => (
            <text
              key={tick.index}
              className="chart-axis-label"
              x={tick.x}
              y={layout.bottom + (layout.compact ? 17 : 18)}
              textAnchor={tick.anchor as 'start' | 'end' | 'middle'}
            >
              {tick.label}
            </text>
          ))}
        </g>

        {activePoint && safeActiveIndex !== null && (
          <g aria-hidden="true">
            <line
              className="chart-hairline"
              x1={activeX}
              x2={activeX}
              y1={layout.top}
              y2={layout.bottom}
            />
            {geometry.layers.map((layer, index) => (
              <circle
                key={layer.key}
                className={`chart-dot chart-dot--${layer.key}`}
                cx={activeX}
                cy={
                  layout.bottom - ((activeTopValues[index] ?? 0) / geometry.scaleMax) * layout.plotH
                }
                r={3.5}
              />
            ))}
          </g>
        )}

        <rect
          className="chart-hit"
          x={layout.left}
          y={layout.top}
          width={layout.plotW}
          height={layout.plotH}
          aria-hidden="true"
          onPointerMove={(event) => setActiveIndex(indexFromClientX(event.clientX))}
          onPointerDown={handlePointerDown}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={() => setActiveIndex(null)}
        />
      </svg>

      {activePoint && (
        <div className="chart-tooltip" style={{ left: tooltipLeft }} aria-hidden="true">
          <div className="chart-tooltip__date">{TOOLTIP_DATE.format(activePoint.date)}</div>
          <div className="chart-tooltip__rows">
            {SERIES.map((series) => (
              <div
                key={series.key}
                className={`chart-tooltip__row${hidden[series.key] ? ' is-hidden' : ''}`}
              >
                <span className={`tooltip-dot tooltip-dot--${series.key}`} aria-hidden="true" />
                <span className="tooltip-label">{series.label}</span>
                <span className="tooltip-value">
                  {EXACT_NUMBER.format(pickValue(activePoint, series.key))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <span className="chart-sr-only" aria-live="polite">
        {liveText}
      </span>
    </div>
  )
}
