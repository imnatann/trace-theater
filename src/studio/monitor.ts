import type { Summary } from './data.ts'

export const watchWindow = 60 * 60 * 1000
export const quietPeriod = 60_000

export function exclusion(s: Summary) {
  if (s.parent) return 'child'
  if (s.messages > 1) return 'multiple'
  if (s.messages !== 1) return 'empty'
  if (!s.tools.some((t) => t.name === 'edit' || t.name === 'write')) return 'readOnly'
  return null
}

// Keep the dashboard and the server's intake filter in sync. File history
// and final output are checked only after the server selects the session.
export function watchSummary(sessions: Summary[], since: number, now: number, seen: Set<string>) {
  const counts = { child: 0, multiple: 0, empty: 0, readOnly: 0, edits: 0 }
  const fresh = { ...counts }
  let ready: string | undefined,
    settlingUntil = 0
  let total = 0,
    newCount = 0
  for (const s of sessions) {
    if (!s.id.startsWith('omp-')) continue
    total++
    const reason = exclusion(s)
    counts[reason ?? 'edits']++
    if (s.started < since || s.started > now || seen.has(s.id)) continue
    newCount++
    fresh[reason ?? 'edits']++
    if (reason) continue
    if (s.ended + quietPeriod <= now) ready ??= s.id
    else if (!settlingUntil || settlingUntil > s.ended + quietPeriod)
      settlingUntil = s.ended + quietPeriod
  }
  return { total, newCount, counts, fresh, ready, settlingUntil }
}
