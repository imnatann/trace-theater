import type { Activity, Bucket, Recording, Summary } from './data.ts'

const isNumber = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

function bucketFor(map: Map<string, Bucket>, name: string): Bucket {
  let b = map.get(name)
  if (!b) {
    b = { name, calls: 0, errors: 0, ms: 0, measured: 0, tokens: 0, cache: 0, repeats: 0 }
    map.set(name, b)
  }
  return b
}

function addTiming(b: Bucket, ev: Activity, ms: number): void {
  b.calls++
  b.ms += ms
  if (!ev.estimated) b.measured += ms
}

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function summarizeSession(recording: Recording): Summary {
  const tools = new Map<string, Bucket>()
  const models = new Map<string, Bucket>()
  const overhead = new Map<string, Bucket>()
  const intervals: [number, number][] = []

  let ended = recording.started
  let messages = 0
  let calls = 0
  let errors = 0
  let repeats = 0
  let tokens = 0
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let backgroundTokens = 0
  let partial = false
  let costUsd: number | undefined = 0

  for (const ev of recording.events) {
    const start = isNumber(ev.start) ? ev.start : 0
    const ms = isNumber(ev.ms) ? Math.max(0, ev.ms) : 0
    const end = start + ms
    if (end > ended) ended = end
    if (ms > 0) intervals.push([start, end])

    if (ev.type === 'user') {
      messages++
      continue
    }

    if (ev.type === 'tool') {
      calls++
      if (ev.error) errors++
      if (ev.repeat) repeats++
      const b = bucketFor(tools, ev.name)
      b.errors += ev.error ? 1 : 0
      b.repeats += ev.repeat ? 1 : 0
      addTiming(b, ev, ms)
      continue
    }

    if (ev.type !== 'model' && ev.type !== 'background') continue

    const inTok = ev.input ?? 0
    const outTok = ev.output ?? 0
    const readTok = ev.cacheRead ?? 0
    const writeTok = ev.cacheWrite ?? 0
    const hasComponents =
      isNumber(ev.input) || isNumber(ev.output) || isNumber(ev.cacheRead) || isNumber(ev.cacheWrite)

    let total: number
    if (isNumber(ev.tokens)) {
      total = ev.tokens
    } else if (hasComponents) {
      total = inTok + outTok + readTok + writeTok
    } else {
      total = 0
      partial = true
    }

    input += inTok
    output += outTok
    cacheRead += readTok
    cacheWrite += writeTok
    tokens += total
    if (ev.type === 'background') backgroundTokens += total

    if (costUsd !== undefined) {
      if (isNumber(ev.costUsd)) costUsd += ev.costUsd
      else costUsd = undefined
    }

    const model = bucketFor(models, ev.model ?? ev.name)
    addTiming(model, ev, ms)
    model.tokens += total
    model.cache += readTok + writeTok

    if (ev.type === 'background') {
      const b = bucketFor(overhead, ev.name)
      addTiming(b, ev, ms)
      b.tokens += total
      b.cache += readTok + writeTok
    }
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let active = 0
  let curStart = 0
  let curEnd = 0
  let hasInterval = false
  for (const [start, end] of intervals) {
    if (!hasInterval || start > curEnd) {
      if (hasInterval) active += curEnd - curStart
      curStart = start
      curEnd = end
      hasInterval = true
    } else if (end > curEnd) {
      curEnd = end
    }
  }
  if (hasInterval) active += curEnd - curStart

  const byMs = (a: Bucket, b: Bucket) => b.ms - a.ms || compareNames(a.name, b.name)
  const byTokens = (a: Bucket, b: Bucket) => b.tokens - a.tokens || compareNames(a.name, b.name)

  return {
    id: recording.id,
    parent: recording.parent,
    repo: recording.repo,
    harness: recording.harness,
    started: recording.started,
    ended,
    active,
    tokens,
    input,
    output,
    cacheRead,
    cacheWrite,
    costUsd,
    partial,
    messages,
    backgroundTokens,
    calls,
    errors,
    repeats,
    models: [...models.values()].sort(byTokens),
    tools: [...tools.values()].sort(byMs),
    overhead: [...overhead.values()].sort(byMs),
    skipped: recording.skipped,
  }
}

export function combineBuckets(rows: Bucket[]): Bucket[] {
  const byName = new Map<string, Bucket>()
  for (const row of rows) {
    const b = byName.get(row.name)
    if (!b) {
      byName.set(row.name, { ...row })
      continue
    }
    b.calls += row.calls
    b.errors += row.errors
    b.ms += row.ms
    b.measured += row.measured
    b.tokens += row.tokens
    b.cache += row.cache
    b.repeats += row.repeats
  }
  return [...byName.values()]
}
