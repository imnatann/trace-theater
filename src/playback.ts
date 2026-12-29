import type { Span, Trace } from './types.ts'

// Most recently started active span wins. At gaps retain the last completed span.
export function atTime(trace: Trace, ms: number): Span {
  let last: Span | undefined
  for (let i = trace.spans.length - 1; i >= 0; i--) {
    const s = trace.spans[i]
    if (s.start > ms) continue
    if (ms < s.end || ms === s.start) return s
    if (!last || s.end > last.end) last = s
  }
  return last ?? trace.spans[0]
}

export function firstFocus(trace: Trace) {
  return trace.spans.find((s) => s.status === 'error') ?? trace.spans[0]
}

export function nextError(trace: Trace, selected: Span, position: number) {
  const errors = trace.spans.filter((s) => s.status === 'error')
  const index = errors.indexOf(selected)
  if (index >= 0 && selected.start === position) return errors[(index + 1) % errors.length]
  return errors.find((s) => s.start >= position) ?? errors[0]
}
