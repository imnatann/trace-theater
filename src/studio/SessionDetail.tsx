import { useEffect, useMemo, useState } from 'react'
import type { Activity as TraceEvent, Recording, Summary } from './data'
import {
  Activity,
  ArrowLeft,
  ChevronRight,
  Cpu,
  Eye,
  Play,
  Search,
  User,
  Wrench,
} from 'lucide-react'
import './detail.css'

type FilterKind = 'all' | TraceEvent['type']

const PAGE_SIZE = 50

const KINDS: { key: FilterKind; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'user', label: 'User' },
  { key: 'model', label: 'Model' },
  { key: 'tool', label: 'Tools' },
  { key: 'background', label: 'Background' },
]

const TYPE_META: Record<TraceEvent['type'], { label: string; Icon: typeof User }> = {
  user: { label: 'User', Icon: User },
  model: { label: 'Model', Icon: Cpu },
  tool: { label: 'Tool', Icon: Wrench },
  background: { label: 'Background', Icon: Activity },
}

function fmtDur(ms: number | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 59_950) return `${(ms / 1000).toFixed(ms < 9950 ? 2 : 1)} s`
  const total = Math.round(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return s ? `${m}m ${s}s` : `${m}m`
}

function fmtTok(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) {
    const v = n / 1000
    return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}k`
  }
  const v = n / 1_000_000
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(2)}M`
}

function fmtCount(n: number | undefined): string {
  return n == null || !Number.isFinite(n) ? '—' : Math.round(n).toLocaleString('en-US')
}

function fmtClock(t: number): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

function eventName(e: TraceEvent): string {
  const name = e.name?.trim()
  if (name) return name
  const model = e.model?.trim()
  if (model) return model
  return e.type === 'user' ? 'Prompt' : `${TYPE_META[e.type].label} call`
}

function totalTokens(e: TraceEvent): number | undefined {
  if (e.tokens != null) return e.tokens
  const parts = [e.input, e.output, e.cacheRead, e.cacheWrite].filter((n): n is number => n != null)
  return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined
}

function uncached(e: TraceEvent) {
  return Math.max(0, (totalTokens(e) ?? 0) - (e.cacheRead ?? 0) - (e.cacheWrite ?? 0))
}
function statusPills(e: TraceEvent): { label: string; cls: string }[] {
  const pills: { label: string; cls: string }[] = []
  if (e.error) pills.push({ label: 'Error', cls: 'is-err' })
  if (e.repeat) pills.push({ label: 'Repeat', cls: 'is-rep' })
  if (!pills.length && e.type !== 'user' && e.ms != null) pills.push({ label: 'OK', cls: 'is-ok' })
  return pills
}

export function SessionDetail({
  recording,
  summary,
  onReplay,
  baseline,
  initial,
  onReveal,
  onBack,
  canReveal,
  revealed,
}: {
  recording: Recording
  summary: Summary
  onReplay: () => void
  baseline: () => void
  initial?: import('./insights').Finding
  onReveal: () => void
  onBack: () => void
  canReveal: boolean
  revealed: boolean
}) {
  const [kind, setKind] = useState<FilterKind>('all')
  const [query, setQuery] = useState('')
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [onlyRepeats, setOnlyRepeats] = useState(false)
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    setKind(
      initial?.kind === 'overhead'
        ? 'background'
        : initial?.kind === 'context'
          ? 'model'
          : initial
            ? 'tool'
            : 'all',
    )
    setQuery(initial?.subject ?? '')
    setOnlyErrors(initial?.kind === 'failures')
    setOnlyRepeats(initial?.kind === 'repeats')
    setPage(0)
    setOpenId(null)
  }, [recording.id])

  const events = useMemo(
    () => [...(recording.events ?? [])].sort((a, b) => a.start - b.start),
    [recording.events],
  )

  const longest = events.reduce((max, e) => Math.max(max, e.ms ?? 0), 1)
  const hasText = events.some((e) => !!e.text)
  const base = recording.started ?? summary.started

  const [order, sort] = useState(
    initial?.kind === 'latency'
      ? 'Slowest'
      : initial?.kind === 'overhead'
        ? 'Uncached'
        : initial?.kind === 'context'
          ? 'Most tokens'
          : 'Timeline',
  )
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = events.filter((e) => {
      if (kind !== 'all' && e.type !== kind) return false
      if (onlyErrors && !e.error) return false
      if (onlyRepeats && !e.repeat) return false
      if (q) {
        const name = (e.name?.trim() || e.model?.trim() || '').toLowerCase()
        const text = revealed && e.text ? e.text.toLowerCase() : ''
        if (!name.includes(q) && !text.includes(q)) return false
      }
      return true
    })
    return order === 'Slowest'
      ? rows.sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0))
      : order === 'Uncached'
        ? rows.sort((a, b) => uncached(b) - uncached(a))
        : order === 'Most tokens'
          ? rows.sort((a, b) => (totalTokens(b) ?? 0) - (totalTokens(a) ?? 0))
          : rows
  }, [events, kind, onlyErrors, onlyRepeats, query, revealed, order])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageEvents = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  const rangeStart = safePage * PAGE_SIZE + 1
  const rangeEnd = Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)

  const hasFilters = kind !== 'all' || query.trim() !== '' || onlyErrors || onlyRepeats
  const clearFilters = () => {
    setKind('all')
    setQuery('')
    setOnlyErrors(false)
    setOnlyRepeats(false)
    setPage(0)
  }

  const id = recording.id || summary.id
  const repo = recording.repo || summary.repo || 'Unknown repository'
  const harness = recording.harness || summary.harness
  const skipped = recording.skipped || summary.skipped || 0
  const metaLine = [
    harness,
    Number.isFinite(base) ? new Date(base).toLocaleString() : null,
    skipped > 0 ? `${skipped} skipped` : null,
    summary.partial ? 'Partial token data' : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const duration = summary.ended - summary.started
  const tokensSub = `in ${fmtTok(summary.input ?? 0)} · out ${fmtTok(summary.output ?? 0)} · cache ${fmtTok((summary.cacheRead ?? 0) + (summary.cacheWrite ?? 0))}`

  return (
    <section className="session-detail" aria-label="Session detail">
      <header className="st-head">
        <div className="st-actions">
          <button type="button" className="st-btn" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden="true" />
            Back
          </button>
          <button type="button" className="st-btn" onClick={baseline}>
            Set baseline
          </button>
          <button type="button" className="st-btn st-btn-accent" onClick={onReplay}>
            <Play size={13} aria-hidden="true" />
            Replay
          </button>
        </div>
        <h2 className="st-title">
          <span className="st-repo">{repo}</span>
          <span className="st-id" title={id}>
            {id}
          </span>
        </h2>
        {metaLine && <p className="st-meta">{metaLine}</p>}
      </header>

      <section className="st-metrics" aria-label="Session metrics">
        <div className="st-metric">
          <span className="st-k">Duration</span>
          <span className="st-v">{fmtDur(duration)}</span>
        </div>
        <div className="st-metric">
          <span className="st-k">Active</span>
          <span className="st-v">{fmtDur(summary.active)}</span>
        </div>
        <div className="st-metric">
          <span className="st-k">Messages</span>
          <span className="st-v">{fmtCount(summary.messages)}</span>
        </div>
        <div className="st-metric">
          <span className="st-k">Calls</span>
          <span className="st-v">{fmtCount(summary.calls)}</span>
        </div>
        <div className="st-metric">
          <span className="st-k">Errors</span>
          <span className={`st-v${summary.errors > 0 ? ' is-err' : ''}`}>
            {fmtCount(summary.errors)}
          </span>
        </div>
        <div className="st-metric">
          <span className="st-k">Repeats</span>
          <span className="st-v">{fmtCount(summary.repeats)}</span>
        </div>
        <div className="st-metric st-metric-wide">
          <span className="st-k">Tokens</span>
          <span className="st-v">{fmtTok(summary.tokens ?? 0)}</span>
          <span className="st-sub">{tokensSub}</span>
        </div>
        {summary.backgroundTokens > 0 && (
          <div className="st-metric">
            <span className="st-k">Background</span>
            <span className="st-v">{fmtTok(summary.backgroundTokens)}</span>
          </div>
        )}
        {typeof summary.costUsd === 'number' && (
          <div className="st-metric">
            <span className="st-k">Cost</span>
            <span className="st-v">
              ${summary.costUsd.toFixed(Math.abs(summary.costUsd) >= 1 ? 2 : 4)}
            </span>
          </div>
        )}
      </section>

      {events.length === 0 ? (
        <div className="st-empty">No events recorded in this session.</div>
      ) : (
        <>
          <div className="st-tools">
            <div className="st-kinds" role="group" aria-label="Filter by type">
              {KINDS.map((k) => (
                <button
                  key={k.key}
                  type="button"
                  className={`st-chip${kind === k.key ? ' is-active' : ''}`}
                  aria-pressed={kind === k.key}
                  onClick={() => {
                    setKind(k.key)
                    setPage(0)
                  }}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <select
              className="tt-select"
              aria-label="Sort events"
              value={order}
              onChange={(e) => {
                sort(e.target.value)
                setPage(0)
              }}
            >
              <option>Timeline</option>
              <option>Slowest</option>
              <option>Most tokens</option>
              <option>Uncached</option>
            </select>
            <label className="st-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={query}
                placeholder={revealed ? 'Search name or chat text' : 'Search name'}
                aria-label={
                  revealed ? 'Search events by name or chat text' : 'Search events by name'
                }
                onChange={(ev) => {
                  setQuery(ev.target.value)
                  setPage(0)
                }}
              />
            </label>
            <button
              type="button"
              className={`st-toggle${onlyErrors ? ' is-active' : ''}`}
              aria-pressed={onlyErrors}
              onClick={() => {
                setOnlyErrors((v) => !v)
                setPage(0)
              }}
            >
              Errors
            </button>
            <button
              type="button"
              className={`st-toggle${onlyRepeats ? ' is-active' : ''}`}
              aria-pressed={onlyRepeats}
              onClick={() => {
                setOnlyRepeats((v) => !v)
                setPage(0)
              }}
            >
              Repeats
            </button>
            {hasFilters && filtered.length > 0 && (
              <button
                className="tt-link"
                onClick={() => {
                  clearFilters()
                  sort('Timeline')
                }}
              >
                Clear filters
              </button>
            )}
            {canReveal && !revealed && (
              <button type="button" className="st-reveal" onClick={onReveal}>
                <Eye size={14} aria-hidden="true" />
                Show chat text
              </button>
            )}
            {revealed && !hasText && <span className="st-revealed">No chat text recorded</span>}
            {revealed && hasText && (
              <button type="button" className="st-reveal" onClick={onReveal}>
                Hide chat text
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="st-empty">
              <span>No events match the current filters.</span>
              {hasFilters && (
                <button type="button" className="st-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="st-log">
                <div className="st-cols" aria-hidden="true">
                  <span />
                  <span>Time</span>
                  <span>Type</span>
                  <span>Name</span>
                  <span>Status</span>
                  <span>Latency</span>
                  <span>Tokens</span>
                </div>
                <ul className="st-events">
                  {pageEvents.map((e, i) => {
                    const { label: kindLabel, Icon } = TYPE_META[e.type]
                    const open = openId === e.id
                    const name = eventName(e)
                    const tokens = totalTokens(e)
                    const pills = statusPills(e)
                    const snippet = revealed && e.text ? e.text.replace(/\s+/g, ' ').trim() : ''
                    const off = e.start - base
                    return (
                      <li key={`${e.id}-${i}`} className={`st-event${open ? ' is-open' : ''}`}>
                        <button
                          type="button"
                          className="st-row"
                          style={
                            {
                              '--latency': ((e.ms ?? 0) / longest) * 100 + '%',
                            } as React.CSSProperties
                          }
                          aria-expanded={open}
                          onClick={() => setOpenId(open ? null : e.id)}
                        >
                          <span className="st-caret">
                            <ChevronRight size={14} aria-hidden="true" />
                          </span>
                          <span className="st-time" title={new Date(e.start).toLocaleString()}>
                            {off < 0 ? '−' : '+'}
                            {fmtDur(Math.abs(off))}
                          </span>
                          <span className={`st-kind is-${e.type}`}>
                            <Icon size={12} aria-hidden="true" />
                            <span>{kindLabel}</span>
                          </span>
                          <span className="st-name">
                            <span className="st-name-line">{name}</span>
                            {snippet && <span className="st-snippet">{snippet}</span>}
                          </span>
                          <span className="st-status">
                            {pills.length ? (
                              pills.map((p) => (
                                <span key={p.label} className={`st-pill ${p.cls}`}>
                                  {p.label}
                                </span>
                              ))
                            ) : (
                              <span className="st-dash">—</span>
                            )}
                          </span>
                          <span
                            className={`st-lat${e.ms == null ? ' is-dim' : ''}`}
                            title={e.estimated ? 'Estimated duration' : undefined}
                          >
                            {e.ms == null ? '—' : `${e.estimated ? '~' : ''}${fmtDur(e.ms)}`}
                          </span>
                          <span className={`st-tok${tokens == null ? ' is-dim' : ''}`}>
                            {tokens == null ? '—' : fmtTok(tokens)}
                          </span>
                        </button>
                        {open && (
                          <div className="st-more">
                            <dl className="st-break">
                              <div>
                                <dt>Event</dt>
                                <dd>{e.id}</dd>
                              </div>
                              <div>
                                <dt>Start</dt>
                                <dd title={new Date(e.start).toLocaleString()}>
                                  {fmtClock(e.start)} · {off < 0 ? '−' : '+'}
                                  {fmtDur(Math.abs(off))}
                                </dd>
                              </div>
                              {e.ms != null && (
                                <div>
                                  <dt>Duration</dt>
                                  <dd>
                                    {fmtDur(e.ms)}
                                    {e.estimated ? ' (estimated)' : ''}
                                  </dd>
                                </div>
                              )}
                              {e.model && e.model !== name && (
                                <div>
                                  <dt>Model</dt>
                                  <dd>{e.model}</dd>
                                </div>
                              )}
                              {e.input != null && (
                                <div>
                                  <dt>Input</dt>
                                  <dd>{fmtCount(e.input)}</dd>
                                </div>
                              )}
                              {e.output != null && (
                                <div>
                                  <dt>Output</dt>
                                  <dd>{fmtCount(e.output)}</dd>
                                </div>
                              )}
                              {e.cacheRead != null && (
                                <div>
                                  <dt>Cache read</dt>
                                  <dd>{fmtCount(e.cacheRead)}</dd>
                                </div>
                              )}
                              {e.cacheWrite != null && (
                                <div>
                                  <dt>Cache write</dt>
                                  <dd>{fmtCount(e.cacheWrite)}</dd>
                                </div>
                              )}
                              {e.tokens != null && (
                                <div>
                                  <dt>Total tokens</dt>
                                  <dd>{fmtCount(e.tokens)}</dd>
                                </div>
                              )}
                              {e.costUsd != null && (
                                <div>
                                  <dt>Cost</dt>
                                  <dd>${e.costUsd.toFixed(Math.abs(e.costUsd) >= 1 ? 2 : 4)}</dd>
                                </div>
                              )}
                            </dl>
                            {e.text &&
                              (revealed ? (
                                <div className="st-text">{e.text}</div>
                              ) : (
                                <div className="st-masked">
                                  Chat text is masked.
                                  {canReveal ? ' Use “Show chat text” above to reveal it.' : ''}
                                </div>
                              ))}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
              <footer className="st-pager">
                <span className="st-range">
                  {rangeStart}–{rangeEnd} of {filtered.length}
                </span>
                {totalPages > 1 && (
                  <div className="st-page-btns">
                    <button
                      type="button"
                      className="st-page-btn"
                      disabled={safePage === 0}
                      onClick={() => setPage(Math.max(0, safePage - 1))}
                    >
                      Previous
                    </button>
                    <span className="st-page-num">
                      {safePage + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="st-page-btn"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
                    >
                      Next
                    </button>
                  </div>
                )}
              </footer>
            </>
          )}
        </>
      )}
    </section>
  )
}
