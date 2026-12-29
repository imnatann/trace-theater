import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ChevronDown, Pause, Play, SkipBack, SkipForward, TriangleAlert } from 'lucide-react'
import { duration } from './types'
import type { Kind, Span, Trace } from './types'
import './player.css'

const HEIGHT = 108
const CENTER_Y = 51
const MAX_HALF = 36
const MIN_HALF = 1.2
const PAD = 12
const ERROR_Y = 9
const SPEEDS = [0.5, 1, 1.5, 2, 4]

const PROFILES: Record<Kind, { amp: number; period: number; sharpness: number }> = {
  agent: { amp: 0.82, period: 760, sharpness: 1.05 },
  llm: { amp: 0.98, period: 460, sharpness: 0.9 },
  tool: { amp: 0.9, period: 340, sharpness: 1.9 },
  retrieval: { amp: 0.78, period: 620, sharpness: 1.35 },
  other: { amp: 0.58, period: 900, sharpness: 1.6 },
}

const TICK_STEPS = [
  1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000,
  600000, 1800000, 3600000,
]

interface Bar {
  x: number
  half: number
  error: boolean
}

interface Tick {
  ms: number
  x: number
  label: string
  anchor: 'start' | 'middle' | 'end'
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function formatTime(ms: number): string {
  const totalCs = Math.max(0, Math.floor(ms / 10))
  const cs = totalCs % 100
  const totalSeconds = Math.floor(totalCs / 100)
  const seconds = totalSeconds % 60
  const minutes = Math.floor(totalSeconds / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function formatTick(ms: number): string {
  const totalSeconds = Math.round(ms / 1000)
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
}

function hashString(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function spanEnergy(span: Span, t: number): number {
  const spanDuration = span.end - span.start
  if (spanDuration <= 0) return 0

  const u = clamp((t - span.start) / spanDuration, 0, 1)
  const profile = PROFILES[span.kind]
  const phase = ((hashString(span.id) % 997) / 997) * Math.PI * 2
  const cycles = Math.max(1, spanDuration / profile.period)
  const theta = u * Math.PI * 2 * cycles + phase
  const pulse = 0.5 + 0.5 * (0.68 * Math.sin(theta) + 0.32 * Math.sin(theta * 2.17 + 1.3))
  const edge = Math.pow(Math.sin(Math.PI * u), 0.5)

  return edge * profile.amp * (0.07 + 0.93 * Math.pow(Math.max(0, pulse), profile.sharpness))
}

function chooseTickStep(totalMs: number, plotWidth: number): number {
  const maxTicks = Math.max(2, Math.floor(plotWidth / 58))
  const target = totalMs / maxTicks
  for (const step of TICK_STEPS) {
    if (step >= target) return step
  }
  return Math.ceil(target / 3600000) * 3600000
}

export function Player({
  trace,
  position,
  playing,
  speed,
  onPlay,
  onSpeed,
  onSeek,
  onStep,
  onError,
}: {
  trace: Trace
  position: number
  playing: boolean
  speed: number
  onPlay: () => void
  onSpeed: (speed: number) => void
  onSeek: (ms: number) => void
  onStep: (delta: number) => void
  onError: () => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const [width, setWidth] = useState(720)
  const uid = `tt-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  useEffect(() => {
    const el = stageRef.current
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

  const totalMs = useMemo(() => Math.max(1, duration(trace)), [trace])
  const spans = trace.spans
  const clampedPosition = clamp(position, 0, totalMs)
  const plotWidth = Math.max(1, width - PAD * 2)
  const playX = PAD + (clampedPosition / totalMs) * plotWidth

  const bars = useMemo(() => {
    const step = width < 480 ? 3.5 : 4
    const count = Math.max(2, Math.floor(plotWidth / step) + 1)
    const spacing = plotWidth / (count - 1)
    const barWidth = Math.min(2.6, Math.max(1.6, spacing * 0.58))
    const list: Bar[] = []

    for (let i = 0; i < count; i++) {
      const x = PAD + i * spacing
      const t = (i / (count - 1)) * totalMs
      let best = 0
      let errorEnergy = 0

      for (const span of spans) {
        if (t < span.start || t > span.end) continue
        const energy = spanEnergy(span, t)
        if (energy > best) best = energy
        if (span.status === 'error' && energy > errorEnergy) errorEnergy = energy
      }

      const isError = errorEnergy > 0.04
      const energy = isError ? Math.min(1, Math.max(best, errorEnergy * 1.1)) : best
      const half = MIN_HALF + energy * (MAX_HALF - MIN_HALF)
      list.push({ x: x - barWidth / 2, half, error: isError })
    }

    return { list, barWidth }
  }, [plotWidth, spans, totalMs, width])

  const ticks = useMemo(() => {
    const step = chooseTickStep(totalMs, plotWidth)
    const list: Tick[] = []
    for (let ms = 0; ms <= totalMs; ms += step) {
      const x = PAD + (ms / totalMs) * plotWidth
      const anchor = x < PAD + 16 ? 'start' : x > width - PAD - 16 ? 'end' : 'middle'
      list.push({ ms, x, label: step < 1000 ? ms + 'ms' : formatTick(ms), anchor })
    }
    return list
  }, [plotWidth, totalMs, width])

  const errorSpans = useMemo(() => spans.filter((span) => span.status === 'error'), [spans])
  const errorMarkers = useMemo(
    () =>
      errorSpans.map((span) => ({
        id: span.id,
        x: PAD + clamp(span.start / totalMs, 0, 1) * plotWidth,
        label: `${span.name} · ${formatTime(span.start)}`,
      })),
    [errorSpans, plotWidth, totalMs],
  )

  const waveGradientId = `${uid}-wave`
  const errorGradientId = `${uid}-error`
  const glowFilterId = `${uid}-glow`
  const clipId = `${uid}-clip`
  const waveFill = `url(#${waveGradientId})`
  const errorFill = `url(#${errorGradientId})`

  const seekAt = (clientX: number) => {
    const el = stageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const plot = rect.width - PAD * 2
    if (plot <= 0) return
    const ratio = clamp((clientX - rect.left - PAD) / plot, 0, 1)
    onSeek(ratio * totalMs)
  }

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    seekAt(event.clientX)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) seekAt(event.clientX)
  }

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    seekAt(event.clientX)
    draggingRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handlePointerCancel = () => {
    draggingRef.current = false
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = Math.max(100, Math.round(totalMs / 100))
    let next: number | null = null

    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        next = clampedPosition - step
        break
      case 'ArrowRight':
      case 'ArrowUp':
        next = clampedPosition + step
        break
      case 'PageDown':
        next = clampedPosition - step * 10
        break
      case 'PageUp':
        next = clampedPosition + step * 10
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = totalMs
        break
    }

    if (next === null) return
    event.preventDefault()
    onSeek(clamp(next, 0, totalMs))
  }

  return (
    <section className="tt-player" aria-label="Replay player">
      <div className="tt-player__bar">
        <div className="tt-player__transport">
          <button
            type="button"
            className="tt-player__play"
            onClick={onPlay}
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause' : 'Play'}
          >
            {playing ? (
              <Pause size={15} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={16} fill="currentColor" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="tt-player__skip"
            onClick={() => onStep(-1)}
            aria-label="Step backward"
            title="Step backward"
          >
            <SkipBack size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="tt-player__skip"
            onClick={() => onStep(1)}
            aria-label="Step forward"
            title="Step forward"
          >
            <SkipForward size={14} aria-hidden="true" />
          </button>
        </div>

        <div
          className="tt-player__time"
          aria-label={`${formatTime(clampedPosition)} of ${formatTime(totalMs)}`}
        >
          <span>{formatTime(clampedPosition)}</span>
          <span className="tt-player__time-sep">/</span>
          <span className="tt-player__time-total">{formatTime(totalMs)}</span>
        </div>

        <div className="tt-player__spacer" />

        <label className="tt-player__speed">
          <span className="tt-player__sr-only">Playback speed</span>
          <select
            value={speed}
            onChange={(event) => onSpeed(Number(event.currentTarget.value))}
            aria-label="Playback speed"
          >
            {SPEEDS.map((option) => (
              <option key={option} value={option}>
                {option}×
              </option>
            ))}
          </select>
          <ChevronDown className="tt-player__speed-icon" size={12} aria-hidden="true" />
        </label>

        <button
          type="button"
          className="tt-player__jump"
          onClick={onError}
          disabled={errorSpans.length === 0}
          aria-label="Jump to error"
          title={errorSpans.length > 0 ? 'Jump to error' : 'No errors'}
        >
          <TriangleAlert size={14} aria-hidden="true" />
          <span className="tt-player__jump-label">Jump to error</span>
        </button>
      </div>

      <div
        ref={stageRef}
        className="tt-player__stage"
        role="slider"
        tabIndex={0}
        aria-label="Timeline position"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalMs)}
        aria-valuenow={Math.round(clampedPosition)}
        aria-valuetext={`${formatTime(clampedPosition)} of ${formatTime(totalMs)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
        onKeyDown={handleKeyDown}
      >
        <svg
          className="tt-player__svg"
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <linearGradient
              id={waveGradientId}
              gradientUnits="userSpaceOnUse"
              x1={PAD}
              y1="0"
              x2={width - PAD}
              y2="0"
            >
              <stop offset="0%" stopColor="#8ca4ff" />
              <stop offset="14%" stopColor="#4f7dff" />
              <stop offset="30%" stopColor="#8b6cff" />
              <stop offset="46%" stopColor="#35c9ff" />
              <stop offset="60%" stopColor="#5c8cff" />
              <stop offset="76%" stopColor="#4be3c4" />
              <stop offset="90%" stopColor="#7c9bff" />
              <stop offset="100%" stopColor="#a07cff" />
            </linearGradient>
            <linearGradient id={errorGradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ff9b8c" />
              <stop offset="50%" stopColor="#ff5c74" />
              <stop offset="100%" stopColor="#ff8a7a" />
            </linearGradient>
            <filter
              id={glowFilterId}
              filterUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={width}
              height={HEIGHT}
            >
              <feGaussianBlur stdDeviation="2.8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <clipPath id={clipId}>
              <rect x="0" y="0" width={playX} height={HEIGHT} />
            </clipPath>
          </defs>

          <line x1={PAD} x2={width - PAD} y1={CENTER_Y} y2={CENTER_Y} className="tt-player__axis" />

          <g>
            {bars.list.map((bar, index) => (
              <rect
                key={index}
                x={bar.x}
                y={CENTER_Y - bar.half}
                width={bars.barWidth}
                height={bar.half * 2}
                rx={bars.barWidth / 2}
                fill={bar.error ? errorFill : waveFill}
                opacity={bar.error ? 0.86 : 0.6}
              />
            ))}
          </g>

          <g clipPath={`url(#${clipId})`} filter={`url(#${glowFilterId})`}>
            {bars.list.map((bar, index) => (
              <rect
                key={index}
                x={bar.x}
                y={CENTER_Y - bar.half}
                width={bars.barWidth}
                height={bar.half * 2}
                rx={bars.barWidth / 2}
                fill={bar.error ? errorFill : waveFill}
              />
            ))}
          </g>

          <g>
            {ticks.map((tick) => (
              <g key={tick.ms}>
                <line x1={tick.x} x2={tick.x} y1={94} y2={97} className="tt-player__tick-mark" />
                <text x={tick.x} y={105} textAnchor={tick.anchor} className="tt-player__tick">
                  {tick.label}
                </text>
              </g>
            ))}
          </g>

          <g>
            {errorMarkers.map((marker) => (
              <g key={marker.id}>
                <path
                  d={`M ${marker.x} ${ERROR_Y - 4.5} L ${marker.x + 4.5} ${ERROR_Y} L ${marker.x} ${ERROR_Y + 4.5} L ${marker.x - 4.5} ${ERROR_Y} Z`}
                  className="tt-player__error-diamond"
                />
                <title>{marker.label}</title>
              </g>
            ))}
          </g>

          <g pointerEvents="none">
            <line x1={playX} x2={playX} y1={6} y2={95} className="tt-player__playhead-line" />
            <circle cx={playX} cy={6.5} r={5} className="tt-player__playhead-pin" />
            <circle cx={playX} cy={6.5} r={1.8} className="tt-player__playhead-dot" />
          </g>
        </svg>
      </div>
    </section>
  )
}
