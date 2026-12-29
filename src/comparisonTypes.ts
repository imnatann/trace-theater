import type { Span } from './types.ts'

export type Side = 'a' | 'b'
export type Metric = 'duration' | 'tokens' | 'cost' | 'errors'
export interface Reading {
  value?: number // ms, tokens, USD, or number of spans in error
  source: 'recorded' | 'partial' | 'estimated' | 'missing'
}
export type Stats = Record<Metric, Reading>
export interface Pair {
  key: string
  a?: Span
  b?: Span
  depth: number
  change: 'added' | 'removed' | 'fixed' | 'regressed' | 'changed' | 'unchanged'
}
