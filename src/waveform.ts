import type { Kind, Span } from './types'

const MIN_HALF = 1.2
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

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function formatTime(ms: number): string {
  const totalCs = Math.max(0, Math.floor(ms / 10))
  const cs = totalCs % 100
  const totalSeconds = Math.floor(totalCs / 100)
  const seconds = totalSeconds % 60
  const minutes = Math.floor(totalSeconds / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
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
  const phase = ((hashString(span.kind) % 997) / 997) * Math.PI * 2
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

export function makeBars(
  spans: Span[],
  endMs: number,
  totalMs: number,
  plotWidth: number,
  width: number,
  PAD_L: number,
  MAX_HALF: number,
): { list: Bar[]; barWidth: number } {
  const step = width < 480 ? 3.5 : 4
  const count = Math.max(2, Math.floor(plotWidth / step) + 1)
  const spacing = plotWidth / (count - 1)
  const barWidth = Math.min(2.6, Math.max(1.6, spacing * 0.58))
  const list: Bar[] = []

  for (let i = 0; i < count; i++) {
    const t = (i / (count - 1)) * totalMs
    if (t > endMs + 1e-6) break

    let best = 0
    let hasError = false
    for (const span of spans) {
      // Include errors shorter than one display column.
      const radius = totalMs / (count - 1) / 2
      if (span.status === 'error' && t + radius >= span.start && t - radius <= span.end)
        hasError = true
      if (t < span.start || t > span.end) continue
      const energy = spanEnergy(span, t)
      if (energy > best) best = energy
    }

    const isError = hasError
    const energy = isError ? Math.max(0.29, best) : best
    const half = MIN_HALF + energy * (MAX_HALF - MIN_HALF)
    list.push({ x: PAD_L + i * spacing - barWidth / 2, half, error: isError })
  }

  return { list, barWidth }
}

export function makeTicks(
  totalMs: number,
  plotWidth: number,
  width: number,
  PAD_L: number,
  PAD_R: number,
): Tick[] {
  const step = chooseTickStep(totalMs, plotWidth)
  const list: Tick[] = []

  for (let ms = 0; ms <= totalMs + 1e-6; ms += step) {
    const x = PAD_L + (ms / totalMs) * plotWidth
    const anchor = x < PAD_L + 16 ? 'start' : x > width - PAD_R - 16 ? 'end' : 'middle'
    list.push({
      ms,
      x,
      label:
        step < 1000
          ? `${Math.round(ms)}ms`
          : `${Math.floor(Math.round(ms / 1000) / 60)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`,
      anchor,
    })
  }

  return list
}
