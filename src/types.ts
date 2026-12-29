export type Kind = 'agent' | 'llm' | 'tool' | 'retrieval' | 'other'
export interface Span {
  id: string
  name: string
  kind: Kind
  start: number // milliseconds relative to trace start
  end: number
  status: 'ok' | 'error'
  parentId?: string
  error?: string
  input?: unknown
  output?: unknown
  attributes?: Record<string, unknown>
  tokens?: number
  costUsd?: number
  tokensPartial?: boolean
  retryOf?: string
}
export interface Trace {
  id: string
  name: string
  tokens?: number
  costUsd?: number
  spans: Span[] // sorted by start, parent before child
}
export const duration = (t: Trace) => Math.max(1, ...t.spans.map((s) => s.end))
export function time(ms: number): string {
  if (ms > 0 && ms < 1) return +(ms * 1000).toFixed(1) + ' µs'
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s'
}
