import type { Kind, Span, Trace } from './types.ts'

const KINDS: readonly Kind[] = ['agent', 'llm', 'tool', 'retrieval', 'other']
const MAX_SPANS = 5000
const MAX_DEPTH = 64
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER)
const NS_PER_MS = 1_000_000n

const INPUT_KEYS = [
  'gen_ai.tool.call.arguments',
  'tool.arguments',
  'tool.input',
  'gen_ai.input.messages',
  'gen_ai.prompt',
  'gen_ai.request.messages',
  'input.value',
  'input',
  'llm.prompts',
  'retrieval.query',
  'query',
] as const

const OUTPUT_KEYS = [
  'gen_ai.tool.call.result',
  'tool.result',
  'tool.output',
  'gen_ai.output.messages',
  'gen_ai.completion',
  'gen_ai.response.messages',
  'output.value',
  'output',
  'llm.completions',
  'retrieval.documents',
  'documents',
] as const

const RETRY_KEYS = ['retry_of', 'gen_ai.retry_of', 'retryOf', 'llm.retry_of'] as const
const COST_ATTR_KEYS = ['gen_ai.usage.cost_usd', 'llm.cost.total', 'cost_usd'] as const

interface InternalSpan {
  span: Span
  startNs?: bigint
  endNs?: bigint
  seq: number
}

interface TraceRecord {
  id: string
  name?: string
  tokens?: number
  costUsd?: number
  spans: Map<string, InternalSpan>
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid ${label}: expected a non-empty string`)
  }
  return value
}

function safeMillis(value: unknown, label: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error(`Invalid or unsafe ${label}: ${String(value)}`)
  }
  return value
}

function parseNano(value: unknown, label: string): bigint {
  if (typeof value === 'string') {
    const s = value.trim()
    if (!/^\d+$/.test(s)) {
      throw new Error(`Invalid ${label}: expected a non-negative integer nanosecond string`)
    }
    return BigInt(s)
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid or unsafe ${label}: ${value}`)
    }
    return BigInt(value)
  }
  throw new Error(`Invalid ${label}: expected a nanosecond timestamp`)
}

function nsToMs(diffNs: bigint, label: string): number {
  const whole = diffNs / NS_PER_MS
  if (whole > MAX_SAFE) throw new Error(`Unsafe duration in ${label}`)
  return Number(whole) + Number(diffNs % NS_PER_MS) / 1_000_000
}

function parseInt64(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`Invalid or unsafe integer for ${label}: ${value}`)
    }
    return value
  }
  if (typeof value === 'string') {
    const s = value.trim()
    if (!/^-?\d+$/.test(s)) throw new Error(`Invalid integer for ${label}: "${value}"`)
    const big = BigInt(s)
    if (big > MAX_SAFE || big < MIN_SAFE) {
      throw new Error(`Unsafe integer for ${label}: ${value}`)
    }
    return Number(big)
  }
  throw new Error(`Invalid integer for ${label}`)
}

function tokenCount(value: unknown, label: string): number {
  const n = parseInt64(value, label)
  if (n < 0) throw new Error(`Invalid ${label}: must be non-negative`)
  return n
}

function parseCost(value: unknown, label: string): number {
  let n: number
  if (typeof value === 'number') {
    n = value
  } else if (typeof value === 'string') {
    const s = value.trim()
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) {
      throw new Error(`Invalid ${label}: expected a non-negative decimal number`)
    }
    n = Number(s)
  } else {
    throw new Error(`Invalid ${label}: expected a non-negative number`)
  }
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid ${label}: expected a finite non-negative number`)
  }
  return n === 0 ? 0 : n
}

function decodeAnyValue(value: unknown, key: string): unknown {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) {
    throw new Error(`Invalid AnyValue for attribute "${key}"`)
  }
  const v = value as Record<string, unknown>
  if ('stringValue' in v) {
    if (typeof v.stringValue !== 'string') {
      throw new Error(`Invalid stringValue for attribute "${key}"`)
    }
    return v.stringValue
  }
  if ('boolValue' in v) {
    if (typeof v.boolValue !== 'boolean') {
      throw new Error(`Invalid boolValue for attribute "${key}"`)
    }
    return v.boolValue
  }
  if ('intValue' in v) return parseInt64(v.intValue, `attribute "${key}"`)
  if ('doubleValue' in v) {
    const n = v.doubleValue
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new Error(`Invalid or unsafe doubleValue for attribute "${key}"`)
    }
    return n
  }
  if ('arrayValue' in v) {
    const arr = v.arrayValue
    if (!arr || typeof arr !== 'object' || Array.isArray(arr)) {
      throw new Error(`Invalid arrayValue for attribute "${key}"`)
    }
    const values = (arr as Record<string, unknown>).values
    if (values === undefined || values === null) return []
    if (!Array.isArray(values)) {
      throw new Error(`Invalid arrayValue.values for attribute "${key}"`)
    }
    return values.map((item, i) => decodeAnyValue(item, `${key}[${i}]`))
  }
  if ('kvlistValue' in v) {
    const kv = v.kvlistValue
    if (!kv || typeof kv !== 'object' || Array.isArray(kv)) {
      throw new Error(`Invalid kvlistValue for attribute "${key}"`)
    }
    return decodeAttributes((kv as Record<string, unknown>).values, `attribute "${key}"`)
  }
  if ('bytesValue' in v) {
    if (typeof v.bytesValue !== 'string') {
      throw new Error(`Invalid bytesValue for attribute "${key}"`)
    }
    return v.bytesValue
  }
  if (Object.keys(v).length === 0) return null
  throw new Error(`Unsupported AnyValue for attribute "${key}"`)
}

function decodeAttributes(raw: unknown, ctx: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (raw === undefined || raw === null) return out
  if (!Array.isArray(raw)) throw new Error(`Invalid attributes for ${ctx}: expected an array`)
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid attribute entry for ${ctx}`)
    }
    const kv = item as Record<string, unknown>
    if (typeof kv.key !== 'string' || kv.key.length === 0) {
      throw new Error(`Invalid attribute key for ${ctx}`)
    }
    out[kv.key] = decodeAnyValue(kv.value, kv.key)
  }
  return out
}

function attrString(attrs: Record<string, unknown>, key: string): string | undefined {
  const v = attrs[key]
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

function pickAttr(attrs: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const v = attrs[key]
    if (v !== undefined && v !== null) return v
  }
  return undefined
}

function hasNonUsdCurrency(attrs: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(attrs)) {
    const k = key.toLowerCase()
    if (k !== 'currency' && !k.endsWith('.currency') && !k.endsWith('_currency')) continue
    if (value === undefined || value === null) continue
    if (typeof value !== 'string') return true
    const cur = value.trim().toLowerCase()
    if (cur.length > 0 && cur !== 'usd' && cur !== '$') return true
  }
  return false
}

function attributeCost(attrs: Record<string, unknown>, ctx: string): number | undefined {
  const raw = pickAttr(attrs, COST_ATTR_KEYS)
  if (raw === undefined) return undefined
  if (hasNonUsdCurrency(attrs)) return undefined
  return parseCost(raw, `costUsd attribute in ${ctx}`)
}

function maybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const s = value.trim()
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
    try {
      return JSON.parse(s)
    } catch {
      return value
    }
  }
  return value
}

function exceptionMessage(events: unknown): string | undefined {
  if (!Array.isArray(events)) return undefined
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) continue
    const attrs = (ev as Record<string, unknown>).attributes
    if (!Array.isArray(attrs)) continue
    for (const kv of attrs) {
      if (!kv || typeof kv !== 'object' || Array.isArray(kv)) continue
      const item = kv as Record<string, unknown>
      if (item.key !== 'exception.message') continue
      const val = item.value
      if (
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        typeof (val as Record<string, unknown>).stringValue === 'string'
      ) {
        const msg = (val as Record<string, unknown>).stringValue as string
        if (msg.trim().length > 0) return msg
      }
    }
  }
  return undefined
}

function classifyKind(name: string, attrs: Record<string, unknown>): Kind {
  const op = attrString(attrs, 'gen_ai.operation.name')?.toLowerCase()
  const oi = attrString(attrs, 'openinference.span.kind')?.toLowerCase()

  if (op === 'execute_tool' || oi === 'tool') return 'tool'
  if (op === 'invoke_agent' || op === 'create_agent' || oi === 'agent') return 'agent'
  if (
    op === 'chat' ||
    op === 'text_completion' ||
    op === 'generate_content' ||
    op === 'embeddings' ||
    oi === 'llm' ||
    oi === 'embedding'
  ) {
    return 'llm'
  }
  if (oi === 'retriever' || op === 'retrieval' || op === 'retrieve' || op === 'search') {
    return 'retrieval'
  }

  if (
    attrs['gen_ai.tool.name'] !== undefined ||
    attrs['gen_ai.tool.call.id'] !== undefined ||
    attrs['tool.name'] !== undefined ||
    attrs['tool.arguments'] !== undefined
  ) {
    return 'tool'
  }
  if (
    attrs['gen_ai.agent.name'] !== undefined ||
    attrs['gen_ai.agent.id'] !== undefined ||
    attrs['agent.name'] !== undefined
  ) {
    return 'agent'
  }
  if (
    attrs['retrieval.query'] !== undefined ||
    attrs['retriever.name'] !== undefined ||
    attrs['gen_ai.retrieval.query'] !== undefined
  ) {
    return 'retrieval'
  }
  if (
    attrs['gen_ai.request.model'] !== undefined ||
    attrs['gen_ai.response.model'] !== undefined ||
    attrs['gen_ai.system'] !== undefined ||
    attrs['gen_ai.provider.name'] !== undefined ||
    attrs['llm.model'] !== undefined ||
    attrs['gen_ai.prompt'] !== undefined ||
    attrs['gen_ai.completion'] !== undefined ||
    attrs['gen_ai.input.messages'] !== undefined ||
    attrs['gen_ai.output.messages'] !== undefined ||
    attrs['gen_ai.usage.input_tokens'] !== undefined ||
    attrs['gen_ai.usage.output_tokens'] !== undefined ||
    attrs['gen_ai.usage.total_tokens'] !== undefined
  ) {
    return 'llm'
  }

  const lower = name.toLowerCase()
  if (lower.startsWith('execute_tool') || lower.startsWith('tool ') || lower.startsWith('tool.')) {
    return 'tool'
  }
  if (
    lower.startsWith('invoke_agent') ||
    lower.startsWith('create_agent') ||
    lower.startsWith('agent ') ||
    lower.startsWith('agent.')
  ) {
    return 'agent'
  }
  if (lower.startsWith('retriev') || lower.startsWith('vector') || lower.startsWith('search ')) {
    return 'retrieval'
  }
  if (
    lower.startsWith('chat ') ||
    lower.startsWith('chat.') ||
    lower.startsWith('text_completion') ||
    lower.startsWith('generate_content') ||
    lower.startsWith('embeddings ') ||
    lower.startsWith('llm ') ||
    lower.startsWith('llm.')
  ) {
    return 'llm'
  }
  return 'other'
}

function parseOtlpStatus(
  rawStatus: unknown,
  attrs: Record<string, unknown>,
  events: unknown,
): { status: 'ok' | 'error'; error?: string } {
  let code: unknown
  let message: string | undefined
  if (rawStatus !== undefined && rawStatus !== null) {
    if (typeof rawStatus !== 'object' || Array.isArray(rawStatus)) {
      throw new Error('Invalid OTLP span status: expected object')
    }
    const st = rawStatus as Record<string, unknown>
    code = st.code
    if (typeof st.message === 'string' && st.message.trim().length > 0) {
      message = st.message
    }
  }

  let isError = false
  let explicitOk = false
  if (code === 2 || code === '2' || (typeof code === 'string' && /error/i.test(code))) {
    isError = true
  } else if (
    code === 1 ||
    code === '1' ||
    (typeof code === 'string' && /(^ok$|status_code_ok)/i.test(code))
  ) {
    explicitOk = true
  }

  if (!isError && !explicitOk) {
    const attrCode = attrString(attrs, 'otel.status_code')
    if (attrCode && /error/i.test(attrCode)) isError = true
    else if (
      attrs['error'] === true ||
      attrs['error.type'] !== undefined ||
      attrs['exception.type'] !== undefined ||
      attrs['exception.message'] !== undefined
    ) {
      isError = true
    }
  }

  if (!isError) return { status: 'ok' }
  const error =
    message ??
    attrString(attrs, 'error.message') ??
    attrString(attrs, 'exception.message') ??
    exceptionMessage(events) ??
    'Error'
  return { status: 'error', error }
}

function extractTokens(
  attrs: Record<string, unknown>,
  ctx: string,
): { tokens?: number; partial: boolean } {
  const totalRaw = pickAttr(attrs, [
    'gen_ai.usage.total_tokens',
    'llm.usage.total_tokens',
    'usage.total_tokens',
  ])
  const inputRaw = pickAttr(attrs, [
    'gen_ai.usage.input_tokens',
    'gen_ai.usage.prompt_tokens',
    'llm.usage.prompt_tokens',
    'usage.input_tokens',
    'usage.prompt_tokens',
  ])
  const outputRaw = pickAttr(attrs, [
    'gen_ai.usage.output_tokens',
    'gen_ai.usage.completion_tokens',
    'llm.usage.completion_tokens',
    'usage.output_tokens',
    'usage.completion_tokens',
  ])
  const total = totalRaw === undefined ? undefined : tokenCount(totalRaw, `total tokens in ${ctx}`)
  const input = inputRaw === undefined ? undefined : tokenCount(inputRaw, `input tokens in ${ctx}`)
  const output =
    outputRaw === undefined ? undefined : tokenCount(outputRaw, `output tokens in ${ctx}`)
  if (total !== undefined) return { tokens: total, partial: false }
  if (input !== undefined || output !== undefined) {
    const sum = (input ?? 0) + (output ?? 0)
    if (!Number.isSafeInteger(sum)) throw new Error(`Unsafe token count in ${ctx}`)
    return { tokens: sum, partial: input === undefined || output === undefined }
  }
  return { partial: false }
}

function parseOtlpSpan(
  raw: unknown,
  ctx: string,
): { traceId: string; span: Span; startNs: bigint; endNs: bigint } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Invalid ${ctx}: expected object`)
  }
  const s = raw as Record<string, unknown>
  const traceId = nonEmptyString(s.traceId, `traceId in ${ctx}`)
  const id = nonEmptyString(s.spanId, `spanId in ${ctx}`)
  const name = nonEmptyString(s.name, `span name in ${ctx}`)

  let parentId: string | undefined
  if (s.parentSpanId !== undefined && s.parentSpanId !== null) {
    if (typeof s.parentSpanId !== 'string') {
      throw new Error(`Invalid parentSpanId in ${ctx}`)
    }
    if (s.parentSpanId.trim().length > 0 && !/^0+$/.test(s.parentSpanId)) {
      parentId = s.parentSpanId
    }
  }

  const startNs = parseNano(s.startTimeUnixNano, `startTimeUnixNano in ${ctx}`)
  const endNs = parseNano(s.endTimeUnixNano, `endTimeUnixNano in ${ctx}`)
  if (endNs < startNs) {
    throw new Error(`Invalid ${ctx}: endTimeUnixNano is before startTimeUnixNano`)
  }

  const attributes = decodeAttributes(s.attributes, ctx)
  const kind = classifyKind(name, attributes)
  const statusInfo = parseOtlpStatus(s.status, attributes, s.events)
  const usage = extractTokens(attributes, ctx)
  const explicitCost =
    s.costUsd !== undefined && s.costUsd !== null
      ? parseCost(s.costUsd, `costUsd in ${ctx}`)
      : undefined
  const costUsd = explicitCost ?? attributeCost(attributes, ctx)
  const input = maybeJson(pickAttr(attributes, INPUT_KEYS))
  const output = maybeJson(pickAttr(attributes, OUTPUT_KEYS))
  const retryOf = pickAttr(attributes, RETRY_KEYS)
  if (retryOf !== undefined && typeof retryOf !== 'string') {
    throw new Error(`Invalid retry marker in ${ctx}`)
  }

  const span: Span = { id, name, kind, start: 0, end: 0, status: statusInfo.status }
  if (parentId !== undefined) span.parentId = parentId
  if (statusInfo.error !== undefined) span.error = statusInfo.error
  if (input !== undefined) span.input = input
  if (output !== undefined) span.output = output
  if (Object.keys(attributes).length > 0) span.attributes = attributes
  if (usage.tokens !== undefined) span.tokens = usage.tokens
  if (usage.partial) span.tokensPartial = true
  if (costUsd !== undefined) span.costUsd = costUsd
  if (typeof retryOf === 'string' && retryOf.length > 0) span.retryOf = retryOf

  return { traceId, span, startNs, endNs }
}

function parseNativeSpan(raw: unknown, ctx: string): Span {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Invalid ${ctx}: expected object`)
  }
  const s = raw as Record<string, unknown>
  const id = nonEmptyString(s.id, `span id in ${ctx}`)
  const name = nonEmptyString(s.name, `span name in ${ctx}`)

  let kind: Kind = 'other'
  if (s.kind !== undefined && s.kind !== null) {
    if (typeof s.kind !== 'string' || !KINDS.includes(s.kind as Kind)) {
      throw new Error(`Invalid span kind in ${ctx}: ${String(s.kind)}`)
    }
    kind = s.kind as Kind
  }

  const start = safeMillis(s.start, `span start in ${ctx}`)
  const end = safeMillis(s.end, `span end in ${ctx}`)
  if (end < start) {
    throw new Error(`Invalid ${ctx}: end (${end}) is before start (${start})`)
  }

  let status: 'ok' | 'error' = 'ok'
  if (s.status !== undefined && s.status !== null) {
    if (s.status !== 'ok' && s.status !== 'error') {
      throw new Error(`Invalid span status in ${ctx}: ${String(s.status)}`)
    }
    status = s.status
  }

  let parentId: string | undefined
  if (s.parentId !== undefined && s.parentId !== null) {
    if (typeof s.parentId !== 'string') throw new Error(`Invalid parentId in ${ctx}`)
    if (s.parentId.trim().length > 0) parentId = s.parentId
  }

  const span: Span = { id, name, kind, start, end, status }
  if (parentId !== undefined) span.parentId = parentId
  if (s.error !== undefined && s.error !== null) {
    if (typeof s.error !== 'string') throw new Error(`Invalid error message in ${ctx}`)
    span.error = s.error
  }
  if ('input' in s) span.input = s.input
  if ('output' in s) span.output = s.output
  if (s.attributes !== undefined && s.attributes !== null) {
    if (typeof s.attributes !== 'object' || Array.isArray(s.attributes)) {
      throw new Error(`Invalid attributes in ${ctx}: expected object`)
    }
    span.attributes = s.attributes as Record<string, unknown>
  }
  if (s.tokens !== undefined && s.tokens !== null) {
    span.tokens = tokenCount(s.tokens, `tokens in ${ctx}`)
  }
  if (s.tokensPartial !== undefined && s.tokensPartial !== null) {
    if (typeof s.tokensPartial !== 'boolean') {
      throw new Error(`Invalid tokensPartial in ${ctx}: expected boolean`)
    }
    span.tokensPartial = s.tokensPartial
  }
  const explicitCost =
    s.costUsd !== undefined && s.costUsd !== null
      ? parseCost(s.costUsd, `costUsd in ${ctx}`)
      : undefined
  const costUsd =
    explicitCost ?? (span.attributes ? attributeCost(span.attributes, ctx) : undefined)
  if (costUsd !== undefined) span.costUsd = costUsd
  if (s.retryOf !== undefined && s.retryOf !== null) {
    if (typeof s.retryOf !== 'string') throw new Error(`Invalid retryOf in ${ctx}`)
    if (s.retryOf.trim().length > 0) span.retryOf = s.retryOf
  }
  return span
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const ak = Object.keys(ao)
  if (ak.length !== Object.keys(bo).length) return false
  for (const key of ak) {
    if (!Object.prototype.hasOwnProperty.call(bo, key)) return false
    if (!deepEqual(ao[key], bo[key])) return false
  }
  return true
}

function orderSpans(traceId: string, entries: InternalSpan[]): Span[] {
  const byId = new Map<string, InternalSpan>()
  for (const e of entries) byId.set(e.span.id, e)

  for (const e of entries) {
    const parentId = e.span.parentId
    if (parentId === undefined) continue
    if (parentId === e.span.id) {
      throw new Error(
        `Hierarchy cycle in trace "${traceId}": span "${e.span.id}" references itself`,
      )
    }
    if (!byId.has(parentId)) delete e.span.parentId
  }

  const indegree = new Map<string, number>()
  const children = new Map<string, InternalSpan[]>()
  for (const e of entries) {
    if (e.span.parentId !== undefined) {
      indegree.set(e.span.id, 1)
      const list = children.get(e.span.parentId)
      if (list) list.push(e)
      else children.set(e.span.parentId, [e])
    } else {
      indegree.set(e.span.id, 0)
    }
  }

  const less = (a: InternalSpan, b: InternalSpan) =>
    a.span.start < b.span.start || (a.span.start === b.span.start && a.seq < b.seq)
  const heap: InternalSpan[] = []
  const push = (item: InternalSpan): void => {
    heap.push(item)
    let i = heap.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!less(heap[i], heap[parent])) break
      ;[heap[i], heap[parent]] = [heap[parent], heap[i]]
      i = parent
    }
  }
  const pop = (): InternalSpan => {
    const top = heap[0]
    const last = heap.pop() as InternalSpan
    if (heap.length > 0) {
      heap[0] = last
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let smallest = i
        if (left < heap.length && less(heap[left], heap[smallest])) smallest = left
        if (right < heap.length && less(heap[right], heap[smallest])) smallest = right
        if (smallest === i) break
        ;[heap[i], heap[smallest]] = [heap[smallest], heap[i]]
        i = smallest
      }
    }
    return top
  }

  for (const e of entries) {
    if (indegree.get(e.span.id) === 0) push(e)
  }

  const depth = new Map<string, number>()
  const out: Span[] = []
  while (heap.length > 0) {
    const e = pop()
    const d = e.span.parentId !== undefined ? (depth.get(e.span.parentId) ?? 0) + 1 : 1
    if (d > MAX_DEPTH) {
      throw new Error(`Trace "${traceId}" exceeds the maximum hierarchy depth of ${MAX_DEPTH}`)
    }
    depth.set(e.span.id, d)
    out.push(e.span)
    const kids = children.get(e.span.id)
    if (kids) {
      for (const child of kids) {
        const deg = (indegree.get(child.span.id) ?? 0) - 1
        indegree.set(child.span.id, deg)
        if (deg === 0) push(child)
      }
    }
  }

  if (out.length !== entries.length) {
    throw new Error(`Hierarchy cycle detected in trace "${traceId}"`)
  }
  return out
}

export function parseTraces(text: string): Trace[] {
  if (typeof text !== 'string') throw new Error('Trace input must be a string')
  const trimmed = text.trim()
  if (trimmed.length === 0) throw new Error('No trace data provided')

  const values: { value: unknown; where: string }[] = []
  try {
    values.push({ value: JSON.parse(trimmed), where: '' })
  } catch {
    const lines = trimmed.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (line.length === 0) continue
      try {
        values.push({ value: JSON.parse(line), where: ` on line ${i + 1}` })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new Error(`Invalid JSON on line ${i + 1}: ${message}`)
      }
    }
    if (values.length === 0) throw new Error('No trace data provided')
  }

  const traces = new Map<string, TraceRecord>()
  let totalSpans = 0
  let nextSeq = 0

  const getTrace = (id: string): TraceRecord => {
    let rec = traces.get(id)
    if (!rec) {
      rec = { id, spans: new Map() }
      traces.set(id, rec)
    }
    return rec
  }

  const addSpan = (rec: TraceRecord, internal: InternalSpan): void => {
    const id = internal.span.id
    const existing = rec.spans.get(id)
    if (existing) {
      if (
        existing.startNs !== internal.startNs ||
        existing.endNs !== internal.endNs ||
        !deepEqual(existing.span, internal.span)
      ) {
        throw new Error(`Conflicting duplicate span id "${id}" in trace "${rec.id}"`)
      }
      return
    }
    totalSpans++
    if (totalSpans > MAX_SPANS) {
      throw new Error(`Too many spans: maximum is ${MAX_SPANS}`)
    }
    rec.spans.set(id, internal)
  }

  const processNativeTrace = (obj: Record<string, unknown>, where: string): void => {
    const id = nonEmptyString(obj.id, `trace id${where}`)
    const name = nonEmptyString(obj.name, `trace name${where}`)
    if (!Array.isArray(obj.spans)) {
      throw new Error(`Invalid trace "${id}"${where}: "spans" must be an array`)
    }
    let tokens: number | undefined
    if (obj.tokens !== undefined && obj.tokens !== null) {
      tokens = tokenCount(obj.tokens, `tokens in trace "${id}"${where}`)
    }
    let costUsd: number | undefined
    if (obj.costUsd !== undefined && obj.costUsd !== null) {
      costUsd = parseCost(obj.costUsd, `costUsd in trace "${id}"${where}`)
    }
    const rec = getTrace(id)
    if (rec.name !== undefined && rec.name !== name) {
      throw new Error(`Conflicting names for trace "${id}": "${rec.name}" vs "${name}"`)
    }
    rec.name = name
    if (tokens !== undefined) {
      if (rec.tokens !== undefined && rec.tokens !== tokens) {
        throw new Error(`Conflicting tokens for trace "${id}": ${rec.tokens} vs ${tokens}`)
      }
      rec.tokens = tokens
    }
    if (costUsd !== undefined) {
      if (rec.costUsd !== undefined && rec.costUsd !== costUsd) {
        throw new Error(`Conflicting costUsd for trace "${id}": ${rec.costUsd} vs ${costUsd}`)
      }
      rec.costUsd = costUsd
    }
    for (let i = 0; i < obj.spans.length; i++) {
      const span = parseNativeSpan(obj.spans[i], `span #${i + 1} in trace "${id}"${where}`)
      addSpan(rec, { span, seq: nextSeq++ })
    }
  }

  const processOtlpEnvelope = (obj: Record<string, unknown>, where: string): void => {
    const resourceSpans = obj.resourceSpans
    if (!Array.isArray(resourceSpans)) {
      throw new Error(`Invalid OTLP data${where}: "resourceSpans" must be an array`)
    }
    for (let r = 0; r < resourceSpans.length; r++) {
      const rs = resourceSpans[r]
      if (!rs || typeof rs !== 'object' || Array.isArray(rs)) {
        throw new Error(`Invalid resourceSpans[${r}]${where}: expected object`)
      }
      const scopeSpans = (rs as Record<string, unknown>).scopeSpans
      if (scopeSpans === undefined) continue
      if (!Array.isArray(scopeSpans)) {
        throw new Error(`Invalid scopeSpans in resourceSpans[${r}]${where}: expected array`)
      }
      for (let sc = 0; sc < scopeSpans.length; sc++) {
        const ss = scopeSpans[sc]
        if (!ss || typeof ss !== 'object' || Array.isArray(ss)) {
          throw new Error(`Invalid scopeSpans[${sc}]${where}: expected object`)
        }
        const spans = (ss as Record<string, unknown>).spans
        if (spans === undefined) continue
        if (!Array.isArray(spans)) {
          throw new Error(`Invalid spans in scopeSpans[${sc}]${where}: expected array`)
        }
        for (let i = 0; i < spans.length; i++) {
          const parsed = parseOtlpSpan(spans[i], `span #${i + 1} in scopeSpans[${sc}]${where}`)
          const rec = getTrace(parsed.traceId)
          addSpan(rec, {
            span: parsed.span,
            startNs: parsed.startNs,
            endNs: parsed.endNs,
            seq: nextSeq++,
          })
        }
      }
    }
  }

  const processValue = (value: unknown, where: string): void => {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        processValue(value[i], `${where}[${i}]`)
      }
      return
    }
    if (!value || typeof value !== 'object') {
      throw new Error(`Invalid trace data${where}: expected an object`)
    }
    const obj = value as Record<string, unknown>
    if ('resourceSpans' in obj) {
      processOtlpEnvelope(obj, where)
      return
    }
    if ('id' in obj || 'spans' in obj) {
      processNativeTrace(obj, where)
      return
    }
    throw new Error(
      `Unrecognized trace data${where}: expected a native trace or OTLP resourceSpans envelope`,
    )
  }

  for (const item of values) processValue(item.value, item.where)

  const result: Trace[] = []
  if (totalSpans === 0) throw new Error('No spans found in this trace file')
  for (const rec of traces.values()) {
    const entries = [...rec.spans.values()]
    if (!entries.length) throw new Error(`Trace "${rec.id}" has no spans`)
    const nsEntries = entries.filter((e) => e.startNs !== undefined)
    if (nsEntries.length > 0) {
      let traceStart = nsEntries[0].startNs as bigint
      for (const e of nsEntries) {
        const start = e.startNs as bigint
        if (start < traceStart) traceStart = start
      }
      for (const e of nsEntries) {
        const label = `span "${e.span.id}" in trace "${rec.id}"`
        e.span.start = nsToMs((e.startNs as bigint) - traceStart, label)
        e.span.end = nsToMs((e.endNs as bigint) - traceStart, label)
      }
    }
    const ordered = orderSpans(rec.id, entries)
    const name = rec.name ?? ordered[0]?.name ?? rec.id
    const trace: Trace = { id: rec.id, name, spans: ordered }
    if (rec.tokens !== undefined) trace.tokens = rec.tokens
    if (rec.costUsd !== undefined) trace.costUsd = rec.costUsd
    result.push(trace)
  }
  return result
}
