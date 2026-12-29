import { makeBars, makeTicks, clamp, formatTime } from './waveform'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { atTime } from './playback'
import type { Span, Trace } from './types'
import './dual.css'

const HEIGHT = 175
const PAD_L = 32
const PAD_R = 10
const LANE_A_Y = 44
const LANE_B_Y = 96
const LANE_SPLIT = 70
const MAX_HALF = 22
const GRID_TOP = 10
const GRID_BOTTOM = 138
const TICK_MARK_TOP = 140
const TICK_MARK_BOTTOM = 144
const TICK_LABEL_Y = 160

function active(trace: Trace, ms: number) {
  const span = atTime(trace, ms)
  return ms >= span.start && ms <= span.end ? span : undefined
}

export function DualTimeline({
  a,
  b,
  onInspect,
}: {
  a: Trace
  b: Trace
  onInspect: (side: 'a' | 'b', span: Span) => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const [cursor, setCursor] = useState<{ ms: number; side: 'a' | 'b' } | null>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return

    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width)
      if (next > 0) setWidth((prev) => (prev === next ? prev : next))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const endA = useMemo(() => a.spans.reduce((max, span) => Math.max(max, span.end), 0), [a])
  const endB = useMemo(() => b.spans.reduce((max, span) => Math.max(max, span.end), 0), [b])
  const totalMs = Math.max(1, endA, endB)
  const plotWidth = Math.max(1, width - PAD_L - PAD_R)

  const barsA = useMemo(
    () => makeBars(a.spans, endA, totalMs, plotWidth, width, PAD_L, MAX_HALF),
    [a.spans, endA, totalMs, plotWidth, width],
  )
  const barsB = useMemo(
    () => makeBars(b.spans, endB, totalMs, plotWidth, width, PAD_L, MAX_HALF),
    [b.spans, endB, totalMs, plotWidth, width],
  )
  const ticks = useMemo(
    () => makeTicks(totalMs, plotWidth, width, PAD_L, PAD_R),
    [totalMs, plotWidth, width],
  )

  const cursorMs = cursor ? clamp(cursor.ms, 0, totalMs) : null
  const cursorX = cursorMs === null ? null : PAD_L + (cursorMs / totalMs) * plotWidth
  const activeA = cursorMs === null ? undefined : active(a, cursorMs)
  const activeB = cursorMs === null ? undefined : active(b, cursorMs)
  const tipHalf = Math.min(110, Math.max(0, (width - 16) / 2))
  const tipX =
    cursorX === null ? 0 : clamp(cursorX, 8 + tipHalf, Math.max(8 + tipHalf, width - 8 - tipHalf))

  const inspectAt = (side: 'a' | 'b', ms: number) => {
    const span = active(side === 'a' ? a : b, ms)
    if (span) onInspect(side, span)
  }

  const setFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const plot = rect.width - PAD_L - PAD_R
    if (plot <= 0) return
    const ratio = clamp((event.clientX - rect.left - PAD_L) / plot, 0, 1)
    const side: 'a' | 'b' = event.clientY - rect.top < LANE_SPLIT ? 'a' : 'b'
    setCursor({ ms: ratio * totalMs, side })
  }

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    setFromPointer(event)
  }

  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') setCursor(null)
  }

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const plot = rect.width - PAD_L - PAD_R
    if (plot <= 0) return
    const ratio = clamp((event.clientX - rect.left - PAD_L) / plot, 0, 1)
    const side: 'a' | 'b' = event.clientY - rect.top < LANE_SPLIT ? 'a' : 'b'
    inspectAt(side, ratio * totalMs)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const base = cursor?.ms ?? 0
    const step = totalMs / 100
    let next: number | null = null
    let side = cursor?.side ?? 'a'

    switch (event.key) {
      case 'ArrowLeft':
        next = base - step
        break
      case 'ArrowRight':
        next = base + step
        break
      case 'PageDown':
        next = base - step * 10
        break
      case 'PageUp':
        next = base + step * 10
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = totalMs
        break
      case 'ArrowUp':
        side = 'a'
        break
      case 'ArrowDown':
        side = 'b'
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        inspectAt(side, clamp(base, 0, totalMs))
        return
      default:
        return
    }

    event.preventDefault()
    setCursor({ ms: clamp(next ?? base, 0, totalMs), side })
  }

  const endAX = PAD_L + (endA / totalMs) * plotWidth
  const endBX = PAD_L + (endB / totalMs) * plotWidth

  return (
    <div
      ref={rootRef}
      className="tt-dual"
      role="group"
      tabIndex={0}
      aria-label="Dual timeline comparison. Left and right arrows move the cursor, up and down choose trace A or B, and Enter inspects the active span."
      onPointerDown={handlePointerDown}
      onPointerMove={setFromPointer}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={() => setCursor(null)}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onFocus={() => setCursor((prev) => prev ?? { ms: 0, side: 'a' })}
      onBlur={() => setCursor(null)}
    >
      <svg
        className="tt-dual__svg"
        width={width}
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        aria-hidden="true"
        focusable="false"
      >
        <g>
          {ticks.map((tick) => (
            <line
              key={tick.ms}
              x1={tick.x}
              x2={tick.x}
              y1={GRID_TOP}
              y2={GRID_BOTTOM}
              className="tt-dual__grid"
            />
          ))}
        </g>

        <line x1={PAD_L} x2={endAX} y1={LANE_A_Y} y2={LANE_A_Y} className="tt-dual__axis" />
        <line x1={PAD_L} x2={endBX} y1={LANE_B_Y} y2={LANE_B_Y} className="tt-dual__axis" />

        <g>
          {barsA.list.map((bar, index) => (
            <rect
              key={index}
              x={bar.x}
              y={LANE_A_Y - bar.half}
              width={barsA.barWidth}
              height={bar.half * 2}
              rx={barsA.barWidth / 2}
              className={`tt-dual__bar ${bar.error ? 'tt-dual__bar--error' : 'tt-dual__bar--a'}`}
            />
          ))}
        </g>

        <g>
          {barsB.list.map((bar, index) => (
            <rect
              key={index}
              x={bar.x}
              y={LANE_B_Y - bar.half}
              width={barsB.barWidth}
              height={bar.half * 2}
              rx={barsB.barWidth / 2}
              className={`tt-dual__bar ${bar.error ? 'tt-dual__bar--error' : 'tt-dual__bar--b'}`}
            />
          ))}
        </g>

        <g>
          {ticks.map((tick) => (
            <g key={tick.ms}>
              <line
                x1={tick.x}
                x2={tick.x}
                y1={TICK_MARK_TOP}
                y2={TICK_MARK_BOTTOM}
                className="tt-dual__tick-mark"
              />
              <text x={tick.x} y={TICK_LABEL_Y} textAnchor={tick.anchor} className="tt-dual__tick">
                {tick.label}
              </text>
            </g>
          ))}
        </g>

        <g>
          <rect
            x={7}
            y={LANE_A_Y - 9}
            width={18}
            height={18}
            rx={6}
            className="tt-dual__label-pill tt-dual__label-pill--a"
          />
          <text
            x={16}
            y={LANE_A_Y + 3.5}
            textAnchor="middle"
            className="tt-dual__label tt-dual__label--a"
          >
            A
          </text>
          <rect
            x={7}
            y={LANE_B_Y - 9}
            width={18}
            height={18}
            rx={6}
            className="tt-dual__label-pill tt-dual__label-pill--b"
          />
          <text
            x={16}
            y={LANE_B_Y + 3.5}
            textAnchor="middle"
            className="tt-dual__label tt-dual__label--b"
          >
            B
          </text>
        </g>

        {cursorX !== null && (
          <line
            x1={cursorX}
            x2={cursorX}
            y1={GRID_TOP}
            y2={GRID_BOTTOM}
            className="tt-dual__hairline"
          />
        )}
      </svg>

      {cursorX !== null && cursorMs !== null && (
        <div className="tt-dual__tip" style={{ left: tipX }} role="status">
          <div className="tt-dual__tip-time">
            {cursor?.side.toUpperCase()} · {formatTime(cursorMs)}
          </div>
          <div className="tt-dual__tip-row">
            <span className="tt-dual__tip-side tt-dual__tip-side--a">A</span>
            <span className="tt-dual__tip-name">
              {activeA?.name ?? (cursorMs > endA ? 'Finished' : 'Idle')}
            </span>
          </div>
          <div className="tt-dual__tip-row">
            <span className="tt-dual__tip-side tt-dual__tip-side--b">B</span>
            <span className="tt-dual__tip-name">
              {activeB?.name ?? (cursorMs > endB ? 'Finished' : 'Idle')}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
