import { makeBars, makeTicks, clamp, formatTime } from './waveform'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ChevronDown, Pause, Play, SkipBack, SkipForward, TriangleAlert } from 'lucide-react'
import { duration } from './types'
import type { Trace } from './types'
import './player.css'

const HEIGHT = 108
const CENTER_Y = 51
const MAX_HALF = 36
const PAD = 12
const ERROR_Y = 9
const SPEEDS = [0.5, 1, 1.5, 2, 4]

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

  const bars = useMemo(
    () => makeBars(spans, totalMs, totalMs, plotWidth, width, PAD, MAX_HALF),
    [spans, totalMs, plotWidth, width],
  )
  const ticks = useMemo(
    () => makeTicks(totalMs, plotWidth, width, PAD, PAD),
    [totalMs, plotWidth, width],
  )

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
