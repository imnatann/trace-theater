import { useMemo, useState, type CSSProperties } from 'react'
import {
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Database,
  GitCompareArrows,
  ListFilter,
  Search,
  Sparkles,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { formatMetric } from './metrics'
import type { Metric, Pair } from './comparisonTypes'
import type { Kind } from './types'
import './span-diff.css'

type Filter = 'all' | 'errors' | 'slower' | 'added' | 'removed'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All spans' },
  { value: 'errors', label: 'Errors' },
  { value: 'slower', label: 'Slower' },
  { value: 'added', label: 'Added' },
  { value: 'removed', label: 'Removed' },
]

const KIND: Record<Kind, { icon: LucideIcon; label: string }> = {
  agent: { icon: Bot, label: 'Agent' },
  llm: { icon: Sparkles, label: 'LLM' },
  tool: { icon: Wrench, label: 'Tool' },
  retrieval: { icon: Database, label: 'Retrieval' },
  other: { icon: Circle, label: 'Other' },
}

const BADGES: Partial<Record<Pair['change'], string>> = {
  fixed: 'Fixed',
  regressed: 'Regressed',
  added: 'Added',
  removed: 'Removed',
}

const PAGE_SIZE = 100

const spanDuration = (s: Pair['a'] | Pair['b']) => (s ? s.end - s.start : undefined)

function delta(before?: number, after?: number) {
  return before === undefined || after === undefined ? undefined : after - before
}

function SideCell({ side, ms, max }: { side: 'A' | 'B'; ms?: number; max: number }) {
  return (
    <span className={`sd-metric sd-side sd-${side.toLowerCase()}`}>
      <span className="sd-cell-label">{side}</span>
      {ms === undefined ? (
        <span className="sd-dash">—</span>
      ) : (
        <>
          <span className="sd-value">{formatMetric('duration', ms)}</span>
          <span className="sd-track" aria-hidden="true">
            <span
              className="sd-bar"
              style={{ width: `${max > 0 && ms > 0 ? Math.max(1.5, (ms / max) * 100) : 0}%` }}
            />
          </span>
        </>
      )}
    </span>
  )
}

function DeltaCell({ label, metric, value }: { label: string; metric: Metric; value?: number }) {
  return (
    <span className="sd-metric">
      <span className="sd-cell-label">{label}</span>
      {value === undefined ? (
        <span className="sd-dash">—</span>
      ) : (
        <span className={`sd-value sd-delta ${value > 0 ? 'up' : value < 0 ? 'down' : 'flat'}`}>
          {(value > 0 ? '+' : value < 0 ? '-' : '') + formatMetric(metric, Math.abs(value))}
        </span>
      )}
    </span>
  )
}

export function SpanDiff({ pairs, onInspect }: { pairs: Pair[]; onInspect: (pair: Pair) => void }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(0)

  const maxDuration = useMemo(() => {
    let max = 0
    for (const pair of pairs) {
      max = Math.max(max, spanDuration(pair.a) ?? 0, spanDuration(pair.b) ?? 0)
    }
    return max
  }, [pairs])

  const needle = query.trim().toLowerCase()
  const visiblePairs = useMemo(
    () =>
      pairs.filter((pair) => {
        const name = [pair.a?.name, pair.b?.name].join(' ').toLowerCase()
        if (needle && !name.includes(needle)) return false
        if (filter === 'errors') return pair.a?.status === 'error' || pair.b?.status === 'error'
        if (filter === 'slower') {
          const a = spanDuration(pair.a)
          const b = spanDuration(pair.b)
          return a !== undefined && b !== undefined && b > a
        }
        if (filter === 'added') return pair.change === 'added'
        if (filter === 'removed') return pair.change === 'removed'
        return true
      }),
    [pairs, needle, filter],
  )

  const pageCount = Math.max(1, Math.ceil(visiblePairs.length / PAGE_SIZE))
  const current = Math.min(page, pageCount - 1)
  const rows = visiblePairs.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)

  return (
    <section className="sd" aria-label="Span changes">
      <div className="sd-head">
        <h2 className="sd-title">
          <GitCompareArrows size={16} aria-hidden="true" />
          Span changes
        </h2>
        <div className="sd-controls">
          <label className="sd-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(0)
              }}
              placeholder="Search spans"
              aria-label="Search spans"
            />
          </label>
          <span className="sd-filter">
            <ListFilter className="sd-filter-icon" size={13} aria-hidden="true" />
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as Filter)
                setPage(0)
              }}
              aria-label="Filter spans"
            >
              {FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <ChevronDown className="sd-chevron" size={13} aria-hidden="true" />
          </span>
        </div>
      </div>

      <div className="sd-cols" aria-hidden="true">
        <span>Span</span>
        <span>
          <i className="sd-swatch sd-swatch-a" />A
        </span>
        <span>
          <i className="sd-swatch sd-swatch-b" />B
        </span>
        <span>Δ Time</span>
        <span>Δ Tokens</span>
        <span>Δ Cost</span>
      </div>

      {rows.length === 0 ? (
        <div className="sd-empty">No spans match your search.</div>
      ) : (
        <div className="sd-body">
          {rows.map((pair) => {
            const span = pair.a ?? pair.b
            const kind = span?.kind ?? 'other'
            const KindIcon = KIND[kind].icon
            const badge = BADGES[pair.change] ?? (span?.status === 'error' ? 'Error' : undefined)
            const durationA = spanDuration(pair.a)
            const durationB = spanDuration(pair.b)
            return (
              <button
                key={pair.key}
                type="button"
                className="sd-row"
                style={{ '--sd-indent': `${Math.min(pair.depth, 4) * 14}px` } as CSSProperties}
                onClick={() => onInspect(pair)}
              >
                <span className="sd-span">
                  <span className="sd-kind" data-kind={kind} title={KIND[kind].label}>
                    <KindIcon size={14} aria-hidden="true" />
                  </span>
                  <span className="sd-name">{span?.name ?? 'Unnamed span'}</span>
                  {badge && <span className={`sd-badge ${pair.change}`}>{badge}</span>}
                </span>
                <SideCell side="A" ms={durationA} max={maxDuration} />
                <SideCell side="B" ms={durationB} max={maxDuration} />
                <DeltaCell label="Δ Time" metric="duration" value={delta(durationA, durationB)} />
                <DeltaCell
                  label="Δ Tokens"
                  metric="tokens"
                  value={
                    pair.a?.tokensPartial || pair.b?.tokensPartial
                      ? undefined
                      : delta(pair.a?.tokens, pair.b?.tokens)
                  }
                />
                <DeltaCell
                  label="Δ Cost"
                  metric="cost"
                  value={delta(pair.a?.costUsd, pair.b?.costUsd)}
                />
              </button>
            )
          })}
        </div>
      )}

      {pageCount > 1 && (
        <div className="sd-foot">
          <span>{visiblePairs.length} spans</span>
          <div className="sd-pager">
            <button
              type="button"
              onClick={() => setPage(current - 1)}
              disabled={current === 0}
              aria-label="Previous page"
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <span className="sd-page">
              Page {current + 1} of {pageCount}
            </span>
            <button
              type="button"
              onClick={() => setPage(current + 1)}
              disabled={current === pageCount - 1}
              aria-label="Next page"
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
