import type { Activity, Recording } from './data.ts'
import type { Kind, Span, Trace } from '../types.ts'

const MODEL_KEYS = [
  'gen_ai.response.model',
  'gen_ai.request.model',
  'gen_ai.model',
  'llm.model',
  'model',
] as const

const INPUT_KEYS = [
  'tokens.input',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.prompt_tokens',
  'llm.usage.input_tokens',
  'llm.usage.prompt_tokens',
  'usage.input_tokens',
  'usage.prompt_tokens',
  'prompt_tokens',
  'input_tokens',
] as const

const OUTPUT_KEYS = [
  'tokens.output',
  'gen_ai.usage.output_tokens',
  'gen_ai.usage.completion_tokens',
  'llm.usage.output_tokens',
  'llm.usage.completion_tokens',
  'usage.output_tokens',
  'usage.completion_tokens',
  'completion_tokens',
  'output_tokens',
] as const

const CACHE_READ_KEYS = [
  'tokens.cacheRead',
  'cacheRead',
  'cache_read',
  'cache_read_tokens',
  'cache_read_input_tokens',
  'gen_ai.usage.cache_read_input_tokens',
  'gen_ai.usage.cache_read_tokens',
  'gen_ai.usage.cached_tokens',
  'llm.usage.cache_read_tokens',
  'usage.cache_read_input_tokens',
  'usage.cached_tokens',
] as const

const CACHE_WRITE_KEYS = [
  'tokens.cacheWrite',
  'cacheWrite',
  'cache_write',
  'cache_write_tokens',
  'cache_write_input_tokens',
  'cache_creation_tokens',
  'cache_creation_input_tokens',
  'gen_ai.usage.cache_creation_input_tokens',
  'gen_ai.usage.cache_write_input_tokens',
  'llm.usage.cache_creation_tokens',
  'usage.cache_creation_input_tokens',
] as const

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function sum(...values: (number | undefined)[]): number | undefined {
  let total = 0
  let found = false
  for (const value of values) {
    if (value === undefined) continue
    total += value
    found = true
  }
  return found ? total : undefined
}

function firstText(
  attrs: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (!attrs) return undefined
  for (const key of keys) {
    const value = text(attrs[key])
    if (value !== undefined) return value
  }
  return undefined
}

function firstNumber(
  attrs: Record<string, unknown> | undefined,
  keys: readonly string[],
): number | undefined {
  if (!attrs) return undefined
  for (const key of keys) {
    const value = nonNegative(attrs[key])
    if (value !== undefined) return value
  }
  return undefined
}

const clean = (value: number): number => Number(value.toPrecision(12))

function kindFor(type: Activity['type'], model: string | undefined, hasTokens: boolean): Kind {
  if (type === 'model') return 'llm'
  if (type === 'tool') return 'tool'
  if (type === 'background' && (model !== undefined || hasTokens)) return 'llm'
  return 'other'
}

export function toTrace(recording: Recording): Trace {
  const sessionStart = nonNegative(recording.started) ?? 0
  let base = sessionStart
  for (const event of recording.events) {
    const start = nonNegative(event.start)
    if (start !== undefined && start < base) base = start
  }

  const rootId = 'root'
  const used = new Set([rootId])
  const uniqueId = (candidate: string): string => {
    let id = candidate
    for (let n = 1; used.has(id); n++) id = `${candidate}:${n}`
    used.add(id)
    return id
  }

  let calls = 0

  let end = 0
  let totalTokens: number | undefined
  let totalCost: number | undefined

  const entries = recording.events.map((event, index) => {
    if (event.type === 'tool') calls++

    const absStart = nonNegative(event.start) ?? sessionStart
    const start = absStart - base
    const measuredMs = nonNegative(event.ms)
    const finish = start + (measuredMs ?? 0)
    if (finish > end) end = finish

    const type = event.type
    const model = text(event.model)
    const name =
      type === 'model'
        ? (model ?? text(event.name) ?? 'model')
        : (text(event.name) ?? (type === 'background' ? (model ?? 'background') : type))
    const input = nonNegative(event.input)
    const output = nonNegative(event.output)
    const cacheRead = nonNegative(event.cacheRead)
    const cacheWrite = nonNegative(event.cacheWrite)
    const explicitTokens = nonNegative(event.tokens)
    const derivedTokens = sum(input, output, cacheRead, cacheWrite)
    const tokens = explicitTokens ?? derivedTokens
    const partial = explicitTokens === undefined && derivedTokens !== undefined
    const costUsd = nonNegative(event.costUsd)

    const attrs: Record<string, unknown> = { type }
    const modelId = model ?? (type === 'model' ? text(event.name) : undefined)
    if (modelId !== undefined) attrs.model = modelId
    attrs.latency =
      event.estimated === true ? 'inferred' : measuredMs === undefined ? 'unknown' : 'measured'
    if (event.estimated === true) attrs.estimated = true
    if (event.repeat === true) attrs.repeat = true
    if (input !== undefined) attrs['tokens.input'] = input
    if (output !== undefined) attrs['tokens.output'] = output
    if (cacheRead !== undefined) attrs['tokens.cacheRead'] = cacheRead
    if (cacheWrite !== undefined) attrs['tokens.cacheWrite'] = cacheWrite

    if (tokens !== undefined) totalTokens = (totalTokens ?? 0) + tokens
    if (costUsd !== undefined) totalCost = (totalCost ?? 0) + costUsd

    const span: Span = {
      id: uniqueId(text(event.id) ?? `event-${index + 1}`),
      name,
      kind: kindFor(type, model, tokens !== undefined),
      start,
      end: finish,
      status: event.error ? 'error' : 'ok',
      parentId: rootId,
      attributes: attrs,
    }
    if (tokens !== undefined) span.tokens = tokens
    if (partial) span.tokensPartial = true
    if (costUsd !== undefined) span.costUsd = costUsd
    return { index, span }
  })

  entries.sort((a, b) => a.span.start - b.span.start || a.index - b.index)

  const rootAttrs: Record<string, unknown> = {
    harness: recording.harness,
    repo: recording.repo,
    session: recording.id,
    started: recording.started,
    skipped: recording.skipped,
    calls,
  }
  if (recording.parent !== undefined) rootAttrs.parent = recording.parent

  const root: Span = {
    id: rootId,
    name: text(recording.harness) ?? 'Session',
    kind: 'agent',
    start: 0,
    end,
    status: 'ok',
    attributes: rootAttrs,
  }

  const trace: Trace = {
    id: text(recording.id) ?? rootId,
    name: text(recording.repo) ?? text(recording.id) ?? 'Session',
    spans: [root, ...entries.map((entry) => entry.span)],
  }
  if (
    totalTokens !== undefined &&
    !trace.spans.some((s) => s.kind === 'llm' && (s.tokens === undefined || s.tokensPartial))
  )
    trace.tokens = totalTokens
  if (
    totalCost !== undefined &&
    !trace.spans.some((s) => s.kind === 'llm' && s.costUsd === undefined)
  )
    trace.costUsd = clean(totalCost)
  return trace
}

function activityType(span: Span): Activity['type'] {
  if (span.kind === 'tool') return 'tool'
  if (span.kind === 'llm') return span.attributes?.type === 'background' ? 'background' : 'model'
  if (span.attributes?.type === 'user') return 'user'
  if (span.attributes?.type === 'background') return 'background'
  if (span.tokens !== undefined) return 'model'
  return 'tool'
}

function activityFromSpan(span: Span, started: number, index: number): Activity {
  const attrs = span.attributes
  const type = activityType(span)
  const model = firstText(attrs, MODEL_KEYS)
  const name = type === 'model' ? (model ?? text(span.name) ?? 'model') : (text(span.name) ?? type)

  const relStart = nonNegative(span.start) ?? 0
  const relEnd = nonNegative(span.end) ?? relStart
  const input = firstNumber(attrs, INPUT_KEYS)
  const output = firstNumber(attrs, OUTPUT_KEYS)
  const cacheRead = firstNumber(attrs, CACHE_READ_KEYS)
  const cacheWrite = firstNumber(attrs, CACHE_WRITE_KEYS)
  const tokens = nonNegative(span.tokens) ?? sum(input, output, cacheRead, cacheWrite)
  const costUsd = nonNegative(span.costUsd)

  const activity: Activity = {
    id: text(span.id) ?? `event-${index + 1}`,
    type,
    name,
    start: started + relStart,
    ms: Math.max(0, relEnd - relStart),
  }
  if (model !== undefined) activity.model = model
  if (input !== undefined) activity.input = input
  if (output !== undefined) activity.output = output
  if (cacheRead !== undefined) activity.cacheRead = cacheRead
  if (cacheWrite !== undefined) activity.cacheWrite = cacheWrite
  if (tokens !== undefined) activity.tokens = tokens
  if (costUsd !== undefined) activity.costUsd = costUsd
  if (span.status === 'error') activity.error = true
  if (attrs?.estimated === true || attrs?.latency === 'inferred') activity.estimated = true
  if (attrs?.repeat === true) activity.repeat = true
  return activity
}

export function fromTrace(trace: Trace): Recording {
  // Ignore container spans so parent roll-ups cannot double-count their children.
  const parentIds = new Set(trace.spans.map((s) => s.parentId))
  const root = trace.spans.find((s) => !s.parentId)
  const attrs = root?.attributes
  const started = Date.now()
  const leaves = trace.spans.filter((s) => !parentIds.has(s.id))
  const events = leaves.map((span, i) => activityFromSpan(span, started, i))
  if (trace.tokens !== undefined && !events.some((e) => e.tokens !== undefined)) {
    events.push({
      type: 'model',
      id: 'trace-total-' + events.length,
      name: 'Unattributed',
      tokens: trace.tokens,
      start: started,
      costUsd: trace.costUsd,
    })
  }
  return {
    id: text(trace.id) ?? 'trace',
    repo:
      (firstText(attrs, ['repo', 'service.name']) ?? text(trace.name) ?? 'trace')
        .split(/[\\/]/)
        .pop() || 'trace',
    harness: firstText(attrs, ['harness', 'gen_ai.agent.name']) ?? 'Trace',
    started,
    events,
    skipped: 0,
  }
}
