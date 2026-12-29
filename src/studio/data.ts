// The adapter boundary. All times in milliseconds. Event.start is absolute Unix time.
export interface Activity {
  id: string
  type: 'user' | 'model' | 'tool' | 'background'
  name: string // tool name, model ID, or background purpose
  model?: string
  start: number
  ms?: number
  estimated?: boolean // duration inferred
  input?: number // uncached input only
  output?: number
  cacheRead?: number
  cacheWrite?: number
  tokens?: number // total including cache
  costUsd?: number
  error?: boolean
  repeat?: boolean // same name and arguments observed earlier in this session
  text?: string // optional visible user/assistant text, locally opt-in
}
export interface Recording {
  id: string
  parent?: string
  repo: string // label only, never a full path
  harness: string
  started: number
  events: Activity[]
  skipped: number
}
export interface Bucket {
  name: string
  calls: number
  errors: number
  ms: number
  measured: number
  tokens: number
  cache: number
  repeats: number
}
export interface Summary {
  id: string
  parent?: string
  repo: string
  harness: string
  started: number
  ended: number
  active: number // union of timed operations
  tokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  costUsd?: number
  partial: boolean // incomplete token data
  messages: number // user prompts
  backgroundTokens: number
  calls: number // tool calls
  errors: number // tool errors
  repeats: number // repeated tool calls
  models: Bucket[] // all model calls incl background
  tools: Bucket[]
  overhead: Bucket[] // background calls grouped by purpose
  skipped: number
}
export interface IndexData {
  sessions: Summary[]
  scanned: number
  total: number
  skipped: number
  scanning: boolean
  updated: number
  version: number
}
