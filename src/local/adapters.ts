import type { Activity, Recording } from '../studio/data.ts'

const MAX_TEXT = 2000

type Json = Record<string, unknown>

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function parseTime(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v
  if (typeof v === 'string' && v) {
    const t = Date.parse(v)
    return Number.isNaN(t) ? undefined : t
  }
  return undefined
}

function basename(path: unknown): string {
  const parts =
    str(path)
      ?.split(/[\\/]+/)
      .filter(Boolean) ?? []
  return parts[parts.length - 1] ?? 'unknown'
}

function bound(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text
}

function collect(lines: string[]): { records: Json[]; skipped: number } {
  const records: Json[] = []
  let skipped = 0
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (isObj(parsed)) records.push(parsed)
      else skipped++
    } catch {
      skipped++
    }
  }
  return { records, skipped }
}

function finalize(
  events: Activity[],
  harness: string,
  id: string | undefined,
  idPrefix: string,
  repo: string,
  skipped: number,
): Recording | null {
  if (!events.length) return null
  events.sort((a, b) => a.start - b.start)
  const started = events[0].start
  events.forEach((event, index) => {
    event.id = `e${index + 1}`
  })
  return { id: id ?? `${idPrefix}-${started}`, repo, harness, started, events, skipped }
}

export function parseClaude(lines: string[], includeText = false): Recording | null {
  const { records, skipped } = collect(lines)
  const events: Activity[] = []
  let sessionId: string | undefined
  let repo = 'unknown'
  const models = new Map<string, { event: Activity; texts: Set<string>; hasUsage: boolean }>()
  const toolCalls = new Map<string, Activity>()
  const seenToolCalls = new Set<string>()
  const seenResults = new Set<string>()
  const seenTools = new Set<string>()
  let anon = 0

  for (const rec of records) {
    const type = str(rec.type)
    const ts = parseTime(rec.timestamp)
    if (sessionId === undefined) sessionId = str(rec.sessionId)
    if (str(rec.cwd)) repo = basename(rec.cwd)
    if ((type !== 'assistant' && type !== 'user') || ts === undefined) continue
    const msg = isObj(rec.message) ? rec.message : undefined
    if (!msg) continue

    if (type === 'assistant') {
      const model = str(msg.model) ?? 'unknown'
      const msgId = str(msg.id)
      const key = msgId ?? `anon:${anon++}`
      let entry = models.get(key)
      if (!entry) {
        const event: Activity = { id: '', type: 'model', name: model, model, start: ts }
        entry = { event, texts: new Set(), hasUsage: false }
        models.set(key, entry)
        events.push(event)
      }

      const usage = isObj(msg.usage) ? msg.usage : undefined
      if (usage && !entry.hasUsage) {
        const input = num(usage.input_tokens)
        const output = num(usage.output_tokens)
        const cacheRead = num(usage.cache_read_input_tokens)
        const cacheWrite = num(usage.cache_creation_input_tokens)
        if (
          input !== undefined ||
          output !== undefined ||
          cacheRead !== undefined ||
          cacheWrite !== undefined
        ) {
          if (input !== undefined) entry.event.input = input
          if (output !== undefined) entry.event.output = output
          if (cacheRead !== undefined) entry.event.cacheRead = cacheRead
          if (cacheWrite !== undefined) entry.event.cacheWrite = cacheWrite
          entry.event.tokens = (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
          entry.hasUsage = true
        }
      }

      const content = msg.content
      if (typeof content === 'string') {
        if (includeText && content.trim()) entry.texts.add(content)
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (!isObj(block)) continue
          const btype = str(block.type)
          if (btype === 'text') {
            const text = str(block.text)
            if (includeText && text && text.trim()) entry.texts.add(text)
          } else if (btype === 'tool_use') {
            const callId = str(block.id)
            if (callId && seenToolCalls.has(callId)) continue
            if (callId) seenToolCalls.add(callId)
            const name = str(block.name) ?? 'tool'
            const repeatKey = `${name}\u0000${JSON.stringify(block.input ?? null)}`
            const repeat = seenTools.has(repeatKey)
            seenTools.add(repeatKey)
            const tool: Activity = { id: '', type: 'tool', name, start: ts }
            if (repeat) tool.repeat = true
            if (callId) toolCalls.set(callId, tool)
            events.push(tool)
          }
        }
      }
      continue
    }

    const content = msg.content
    const texts: string[] = []
    if (typeof content === 'string') {
      if (content.trim()) texts.push(content)
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (!isObj(block)) continue
        const btype = str(block.type)
        if (btype === 'text') {
          const text = str(block.text)
          if (text && text.trim()) texts.push(text)
        } else if (btype === 'tool_result') {
          const callId = str(block.tool_use_id)
          if (!callId || seenResults.has(callId)) continue
          seenResults.add(callId)
          const tool = toolCalls.get(callId)
          if (!tool) continue
          tool.ms = Math.max(0, ts - tool.start)
          tool.estimated = true
          if (block.is_error === true) tool.error = true
        }
      }
    }
    if (texts.length) {
      const user: Activity = { id: '', type: 'user', name: 'User', start: ts }
      if (includeText) user.text = bound(texts.join('\n'))
      events.push(user)
    }
  }

  for (const { event, texts } of models.values()) {
    if (includeText && texts.size) event.text = bound([...texts].join('\n'))
  }
  return finalize(events, 'Claude Code', sessionId, 'claude', repo, skipped)
}

interface PendingText {
  text: string
  start: number
}

function appendText(event: Activity, pending: PendingText[]): void {
  if (!pending.length) return
  const joined = pending.map((item) => item.text).join('\n')
  event.text = event.text ? bound(`${event.text}\n${joined}`) : bound(joined)
  pending.length = 0
}

export function parseCodex(lines: string[], includeText = false): Recording | null {
  const { records, skipped } = collect(lines)
  const events: Activity[] = []
  let id: string | undefined
  let repo = 'unknown'
  let model = 'unknown'
  let lastTotal: number | undefined
  let lastSig = ''
  const calls = new Map<string, Activity>()
  const seenCalls = new Set<string>()
  const seenTools = new Set<string>()
  const pendingText: PendingText[] = []
  let lastModel: Activity | undefined

  for (const rec of records) {
    const type = str(rec.type)
    const payload = isObj(rec.payload) ? rec.payload : undefined
    if (!payload) continue

    if (type === 'session_meta') {
      if (!id) id = str(payload.id) ?? str(payload.session_id)
      if (str(payload.cwd)) repo = basename(payload.cwd)
      continue
    }

    if (type === 'turn_context') {
      const nextModel = str(payload.model)
      if (nextModel) model = nextModel
      if (repo === 'unknown' && str(payload.cwd)) repo = basename(payload.cwd)
      continue
    }

    if (type === 'response_item') {
      const ptype = str(payload.type)
      if (ptype === 'function_call' || ptype === 'custom_tool_call') {
        const ts = parseTime(rec.timestamp)
        if (ts === undefined) continue
        const callId = str(payload.call_id)
        if (callId && seenCalls.has(callId)) continue
        const name = str(payload.name) ?? 'tool'
        const args =
          typeof payload.arguments === 'string'
            ? payload.arguments
            : JSON.stringify(payload.arguments ?? payload.input ?? null)
        const repeatKey = `${name}\u0000${args}`
        const repeat = seenTools.has(repeatKey)
        seenTools.add(repeatKey)
        const tool: Activity = { id: '', type: 'tool', name, start: ts }
        if (repeat) tool.repeat = true
        if (callId) {
          seenCalls.add(callId)
          calls.set(callId, tool)
        }
        events.push(tool)
      } else if (ptype === 'function_call_output' || ptype === 'custom_tool_call_output') {
        const callId = str(payload.call_id)
        const ts = parseTime(rec.timestamp)
        if (!callId || ts === undefined) continue
        const tool = calls.get(callId)
        if (!tool) continue
        calls.delete(callId)
        tool.ms = Math.max(0, ts - tool.start)
        tool.estimated = true
        if (payload.error === true || payload.is_error === true || payload.success === false) {
          tool.error = true
        }
      }
      continue
    }

    if (type === 'event_msg') {
      const ptype = str(payload.type)
      const ts = parseTime(rec.timestamp)
      if (ptype === 'token_count') {
        if (ts === undefined) continue
        const info = isObj(payload.info) ? payload.info : undefined
        const last = info && isObj(info.last_token_usage) ? info.last_token_usage : undefined
        const total = info && isObj(info.total_token_usage) ? info.total_token_usage : undefined
        if (!last) continue
        const totalTokens = num(total?.total_tokens)
        if (totalTokens !== undefined) {
          if (totalTokens === lastTotal) continue
          lastTotal = totalTokens
        } else {
          const sig = JSON.stringify(last)
          if (sig === lastSig) continue
          lastSig = sig
        }
        const inputTokens = num(last.input_tokens)
        const cached = num(last.cached_input_tokens)
        const output = num(last.output_tokens)
        if (inputTokens === undefined && cached === undefined && output === undefined) continue
        const cacheRead = cached ?? 0
        const event: Activity = { id: '', type: 'model', name: model, model, start: ts }
        if (inputTokens !== undefined) event.input = Math.max(0, inputTokens - cacheRead)
        if (cached !== undefined) event.cacheRead = cached
        if (output !== undefined) event.output = output
        event.tokens = num(last.total_tokens) ?? (inputTokens ?? cacheRead) + (output ?? 0)
        appendText(event, pendingText)
        events.push(event)
        lastModel = event
      } else if (ptype === 'user_message') {
        if (ts === undefined) continue
        const user: Activity = { id: '', type: 'user', name: 'User', start: ts }
        if (includeText) {
          const message = str(payload.message)
          if (message && message.trim()) user.text = bound(message)
        }
        events.push(user)
      } else if (ptype === 'agent_message' && includeText) {
        const message = str(payload.message)
        if (ts !== undefined && message && message.trim()) {
          pendingText.push({ text: message, start: ts })
        }
      }
    }
  }

  if (pendingText.length) {
    if (lastModel) {
      appendText(lastModel, pendingText)
    } else {
      const fallback: Activity = {
        id: '',
        type: 'model',
        name: model,
        model,
        start: pendingText[0].start,
      }
      appendText(fallback, pendingText)
      events.push(fallback)
    }
  }
  return finalize(events, 'Codex CLI', id, 'codex', repo, skipped)
}
