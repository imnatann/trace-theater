import type { Activity, Recording } from '../studio/data.ts'

type Obj = Record<string, unknown>

const MAX_TEXT = 2000

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined
const ms = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Date.parse(v)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

function cleanText(text: string): string {
  const masked = text
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
      '[redacted]',
    )
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, '$1[redacted]')
    .replace(
      /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*([:=])\s*["']?[^\s"',;]+/gi,
      '$1$2[redacted]',
    )
  return masked.length > MAX_TEXT ? masked.slice(0, MAX_TEXT) + '…' : masked
}

// Visible chat text only: thinking and tool call payloads never leave the parser.
function visibleText(content: unknown): string | undefined {
  if (typeof content === 'string') return content.trim() ? content : undefined
  if (!Array.isArray(content)) return undefined
  const parts: string[] = []
  for (const c of content) {
    if (isObj(c) && c.type === 'text' && typeof c.text === 'string') parts.push(c.text)
  }
  const joined = parts.join('\n')
  return joined.trim() ? joined : undefined
}

type Usage = Pick<Activity, 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'tokens' | 'costUsd'>

function readUsage(raw: unknown): Usage {
  if (!isObj(raw)) return {}
  const input = num(raw.input)
  const output = num(raw.output)
  const cacheRead = num(raw.cacheRead)
  const cacheWrite = num(raw.cacheWrite)
  const sum = [input, output, cacheRead, cacheWrite].some((v) => v !== undefined)
    ? (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
    : undefined
  const total = num(raw.totalTokens)
  // totalTokens already includes reasoning; the sum likewise (output covers reasoning).
  const tokens = total !== undefined && total > 0 ? total : (sum ?? total)
  const cost = isObj(raw.cost) ? num(raw.cost.total) : undefined
  const out: Usage = {}
  if (input !== undefined) out.input = input
  if (output !== undefined) out.output = output
  if (cacheRead !== undefined) out.cacheRead = cacheRead
  if (cacheWrite !== undefined) out.cacheWrite = cacheWrite
  if (tokens !== undefined) out.tokens = tokens
  if (cost !== undefined && cost > 0) out.costUsd = cost
  return out
}

function canonical(v: unknown): string {
  if (typeof v === 'string') {
    const t = v.trim()
    if (t.startsWith('{') || t.startsWith('[')) {
      try {
        return canonical(JSON.parse(t))
      } catch {
        // not JSON, compare literally
      }
    }
    return JSON.stringify(v)
  }
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  if (isObj(v)) {
    const keys = Object.keys(v)
      .sort()
      .filter((k) => v[k] !== undefined)
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'
  }
  return JSON.stringify(v ?? null)
}

export function parseOmp(lines: string[], includeText = false): Recording | null {
  const objs: Obj[] = []
  let session: Obj | undefined
  let skipped = 0

  for (const line of lines) {
    if (!line || !line.trim()) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      skipped++
      continue
    }
    if (!isObj(parsed)) {
      skipped++
      continue
    }
    if (parsed.type === 'session') {
      if (!session) session = parsed
      continue
    }
    if (parsed.type === 'title') continue
    if (parsed.type === undefined && typeof parsed.title === 'string' && !('message' in parsed))
      continue
    objs.push(parsed)
  }

  if (!session) return null

  const dir = str(session.cwd)
  const startedHint = ms(session.timestamp)
  const base = startedHint ?? 0
  const events: { ev: Activity; order: number }[] = []
  const ids = new Set<string>()
  const seenArgs = new Set<string>()
  let seq = 0
  let order = 0

  const add = (ev: Activity) => {
    if (ids.has(ev.id)) return
    ids.add(ev.id)
    events.push({ ev, order: order++ })
  }

  type Result = { msg: Obj; outer: Obj }
  const results = new Map<string, Result>()
  for (const o of objs) {
    if (o.type !== 'message') continue
    const m = isObj(o.message) ? o.message : o
    const role = str(m.role) ?? str(o.role)
    if (role !== 'toolResult') continue
    const callId = str(m.toolCallId) ?? str(o.toolCallId)
    if (callId && !results.has(callId)) {
      results.set(callId, { msg: m, outer: o })
    }
  }

  for (const o of objs) {
    const m = isObj(o.message) ? o.message : o

    if (o.type === 'model_usage') {
      const end = ms(o.timestamp)
      const dur = num(o.duration)
      const start = end !== undefined && dur !== undefined ? end - dur : (end ?? base)
      const purpose = str(o.purpose) ?? str(o.name) ?? 'background'
      const model = str(o.model)
      const id = str(o.id) ?? `usage:${end ?? start}:${purpose}:${seq++}`
      add({
        id,
        type: 'background',
        name: purpose,
        ...(model ? { model } : {}),
        start,
        ...(dur !== undefined ? { ms: dur } : {}),
        ...readUsage(o.usage ?? (isObj(o.message) ? o.message.usage : undefined)),
      })
      continue
    }

    if (o.type !== 'message') continue

    const role = str(m.role) ?? str(o.role)

    if (role === 'assistant') {
      const mStart =
        num(m.timestamp) ?? (typeof m.timestamp === 'string' ? ms(m.timestamp) : undefined)
      const mEnd = num(m.completedAt)
      const mDur = num(m.duration)
      const topEnd = ms(o.timestamp)
      const start =
        mStart ??
        (mDur !== undefined && mEnd !== undefined
          ? mEnd - mDur
          : mDur !== undefined && topEnd !== undefined
            ? topEnd - mDur
            : (mEnd ?? topEnd ?? base))
      const dur =
        mDur ??
        (mEnd !== undefined
          ? Math.max(0, mEnd - start)
          : topEnd !== undefined
            ? Math.max(0, topEnd - start)
            : undefined)
      const completion = mEnd ?? (dur !== undefined ? start + dur : (topEnd ?? start))
      const model = str(m.model) ?? str(o.model)
      const id = str(o.id) ?? str(m.id) ?? `assistant:${start}:${seq++}`
      if (ids.has(id)) continue

      const usage = readUsage(m.usage ?? o.usage)
      const ev: Activity = {
        id,
        type: 'model',
        name: model ?? 'unknown',
        ...(model ? { model } : {}),
        start,
        ...(dur !== undefined ? { ms: dur } : {}),
        ...usage,
      }

      if (includeText) {
        const text = visibleText(m.content)
        if (text) ev.text = cleanText(text)
      }
      add(ev)

      const content = Array.isArray(m.content) ? m.content : []
      for (const c of content) {
        if (!isObj(c) || c.type !== 'toolCall') continue
        const name = str(c.name) ?? 'tool'
        const callId = str(c.id) ?? `${id}:tc:${seq++}`
        if (ids.has(callId)) continue

        // Repeat detection compares canonical arguments; payloads are never emitted.
        const key = name + '\u0000' + canonical(c.arguments)
        const repeat = seenArgs.has(key)
        seenArgs.add(key)

        const evCall: Activity = {
          id: callId,
          type: 'tool',
          name,
          start: completion,
          ...(repeat ? { repeat: true } : {}),
        }

        const result = results.get(callId)
        if (result) {
          const rm = result.msg
          const ro = result.outer
          const details = isObj(rm.details)
            ? rm.details
            : isObj(ro.details)
              ? ro.details
              : undefined
          const wall = num(details?.wallTimeMs)
          const end =
            num(rm.timestamp) ??
            (typeof rm.timestamp === 'string' ? ms(rm.timestamp) : undefined) ??
            ms(ro.timestamp)
          if (wall !== undefined && wall >= 0) {
            evCall.ms = wall
          } else if (end !== undefined) {
            evCall.ms = Math.max(0, end - completion)
            evCall.estimated = true
          }
          if (rm.isError === true || ro.isError === true) evCall.error = true
        }
        add(evCall)
      }
      continue
    }

    if (role === 'user') {
      const current = ms(o.timestamp)
      const start =
        num(m.timestamp) ??
        (typeof m.timestamp === 'string' ? ms(m.timestamp) : undefined) ??
        current ??
        base
      const id = str(o.id) ?? str(m.id) ?? `user:${start}:${seq++}`
      if (ids.has(id)) continue
      const ev: Activity = { id, type: 'user', name: 'user', start }
      if (includeText) {
        const text = visibleText(m.content)
        if (text) ev.text = cleanText(text)
      }
      add(ev)
      continue
    }

    // Tool results were paired above. Other metadata carries no visible turn.
  }

  events.sort((a, b) => a.ev.start - b.ev.start || a.order - b.order)

  const parentBase = str(session.parentSession)
    ?.replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop()
  const parent = parentBase?.replace(/\.jsonl$/i, '') || undefined
  const repoBase = dir
    ?.replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop()
  return {
    id: str(session.id) ?? 'unknown',
    ...(parent ? { parent } : {}),
    repo: repoBase || 'unknown',
    harness: 'omp',
    started: startedHint ?? (events.length ? events[0].ev.start : 0),
    events: events.map((e) => e.ev),
    skipped,
  }
}
