import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import {
  Bot,
  ChartNoAxesGantt,
  ChevronDown,
  ChevronRight,
  Circle,
  Database,
  ListFilter,
  Search,
  Sparkles,
  TriangleAlert,
  Wrench,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { duration, time } from './types'
import type { Kind, Span, Trace } from './types'
import './waterfall.css'

interface KindConfig {
  label: string
  icon: LucideIcon
  className: string
}

const KIND: Record<Kind, KindConfig> = {
  agent: { label: 'Agent', icon: Bot, className: 'agent' },
  llm: { label: 'LLM', icon: Sparkles, className: 'llm' },
  tool: { label: 'Tool', icon: Wrench, className: 'tool' },
  retrieval: { label: 'Retrieval', icon: Database, className: 'retrieval' },
  other: { label: 'Other', icon: Circle, className: 'other' },
}

type Filter = 'all' | Kind | 'error'

const FILTER_OPTIONS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All spans' },
  { value: 'agent', label: 'Agent' },
  { value: 'llm', label: 'LLM' },
  { value: 'tool', label: 'Tool' },
  { value: 'retrieval', label: 'Retrieval' },
  { value: 'other', label: 'Other' },
  { value: 'error', label: 'Errors' },
]

interface TreeNode {
  span: Span
  children: TreeNode[]
}

interface RowModel {
  span: Span
  depth: number
  hasChildren: boolean
}

const AXIS_HEIGHT = 38

function buildTree(spans: Span[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>()
  for (const span of spans) nodes.set(span.id, { span, children: [] })

  const roots: TreeNode[] = []
  for (const span of spans) {
    const node = nodes.get(span.id)!
    const parent = span.parentId ? nodes.get(span.parentId) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

function flattenVisible(
  nodes: TreeNode[],
  visible: Set<string>,
  collapsed: Set<string>,
  depth = 0,
  out: RowModel[] = [],
): RowModel[] {
  for (const node of nodes) {
    if (!visible.has(node.span.id)) continue
    const children = node.children.filter((child) => visible.has(child.span.id))
    const hasChildren = children.length > 0
    out.push({ span: node.span, depth, hasChildren })
    if (hasChildren && !collapsed.has(node.span.id)) {
      flattenVisible(children, visible, collapsed, depth + 1, out)
    }
  }
  return out
}

function getAncestorIds(spans: Span[], id: string): string[] {
  const byId = new Map(spans.map((span) => [span.id, span]))
  const result: string[] = []
  const seen = new Set<string>([id])
  let current = byId.get(id)

  while (current?.parentId) {
    const parentId = current.parentId
    if (seen.has(parentId) || !byId.has(parentId)) break
    seen.add(parentId)
    result.push(parentId)
    current = byId.get(parentId)
  }
  return result
}

function niceStep(total: number): number {
  const raw = total / 6
  const power = 10 ** Math.floor(Math.log10(raw))
  const n = raw / power
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10
  return Math.max(1, nice * power)
}

function scrollRowIntoView(scroller: HTMLElement | null, id: string): boolean {
  if (!scroller) return false
  const row = Array.from(scroller.querySelectorAll<HTMLElement>('[data-span-id]')).find(
    (el) => el.dataset.spanId === id,
  )
  if (!row) return false

  const rowRect = row.getBoundingClientRect()
  const boxRect = scroller.getBoundingClientRect()
  const viewTop = boxRect.top + AXIS_HEIGHT

  if (rowRect.top < viewTop) scroller.scrollTop -= viewTop - rowRect.top
  else if (rowRect.bottom > boxRect.bottom) scroller.scrollTop += rowRect.bottom - boxRect.bottom
  return true
}

interface RowProps {
  span: Span
  depth: number
  hasChildren: boolean
  expanded: boolean
  selected: boolean
  total: number
  onSelect: (span: Span) => void
  onToggle: (id: string) => void
}

const Row = memo(function Row({
  span,
  depth,
  hasChildren,
  expanded,
  selected,
  total,
  onSelect,
  onToggle,
}: RowProps) {
  const kind = KIND[span.kind]
  const error = span.status === 'error'
  const Icon = error ? TriangleAlert : kind.icon
  const spanDuration = Math.max(0, span.end - span.start)

  const startPct = Math.min(100, Math.max(0, (span.start / total) * 100))
  const endPct = Math.min(100, Math.max(0, (span.end / total) * 100))
  const widthPct = Math.max(0, endPct - startPct)
  // Keep the duration beside the bar, moving it before bars near the right edge.
  const placeBefore = endPct > 90 && startPct > 35
  const durationStyle: CSSProperties = placeBefore
    ? { right: `calc(${100 - startPct}% + 6px)` }
    : { left: `calc(${endPct}% + 6px)` }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(span)
    } else if (event.key === 'ArrowRight' && hasChildren && !expanded) {
      event.preventDefault()
      onToggle(span.id)
    } else if (event.key === 'ArrowLeft' && hasChildren && expanded) {
      event.preventDefault()
      onToggle(span.id)
    }
  }

  return (
    <div
      className="wt-row"
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={hasChildren ? expanded : undefined}
      aria-selected={selected}
      aria-label={`${span.name}, ${kind.label}${error ? ', error' : ''}, ${time(spanDuration)}`}
      data-span-id={span.id}
      data-depth={depth}
      tabIndex={0}
      style={{ '--depth': String(Math.min(depth, 5)) } as CSSProperties}
      title={error && span.error ? `${span.name}: ${span.error}` : undefined}
      onClick={() => onSelect(span)}
      onKeyDown={handleKeyDown}
    >
      <div className="wt-label">
        {hasChildren ? (
          <button
            type="button"
            className="wt-chevron"
            tabIndex={-1}
            aria-label={expanded ? `Collapse ${span.name}` : `Expand ${span.name}`}
            onClick={(event) => {
              event.stopPropagation()
              onToggle(span.id)
            }}
          >
            {expanded ? (
              <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="wt-chevron-spacer" aria-hidden="true" />
        )}

        <span className={`wt-kind wt-kind--${error ? 'error' : kind.className}`} aria-hidden="true">
          <Icon size={13} strokeWidth={2.3} />
        </span>

        <span className="wt-name" title={span.name}>
          {span.name}
        </span>
      </div>

      <div className="wt-lane">
        <div className="wt-track">
          <span
            className={`wt-bar wt-bar--${error ? 'error' : kind.className}`}
            style={{ left: `${startPct}%`, width: `${widthPct}%` }}
            aria-hidden="true"
          />
          <span className="wt-duration" style={durationStyle}>
            {time(spanDuration)}
          </span>
        </div>
      </div>
    </div>
  )
})

export function Waterfall({
  trace,
  selected,
  position,
  onSelect,
  onSeek,
}: {
  trace: Trace
  selected: Span
  position: number
  onSelect: (span: Span) => void
  onSeek: (ms: number) => void
}) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  const searchInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const firstTraceRef = useRef(true)

  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onSeekRef = useRef(onSeek)
  onSeekRef.current = onSeek

  const selectSpan = useCallback((span: Span) => onSelectRef.current(span), [])
  const toggleSpan = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const total = useMemo(() => duration(trace), [trace])
  const step = useMemo(() => niceStep(total), [total])
  const tree = useMemo(() => buildTree(trace.spans), [trace.spans])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matches = (span: Span) => {
      if (filter === 'error' && span.status !== 'error') return false
      if (filter !== 'all' && filter !== 'error' && span.kind !== filter) return false
      return !needle || span.name.toLowerCase().includes(needle)
    }

    const set = new Set<string>()
    const visit = (nodes: TreeNode[]): boolean => {
      let any = false
      for (const node of nodes) {
        const selfMatch = matches(node.span)
        const childMatch = visit(node.children)
        if (selfMatch || childMatch) {
          set.add(node.span.id)
          any = true
        }
      }
      return any
    }
    visit(tree)
    return set
  }, [tree, filter, query])

  const rows = useMemo(() => flattenVisible(tree, visible, collapsed), [tree, visible, collapsed])

  const filterActive = filter !== 'all' || query.trim() !== ''

  const ticks = useMemo(() => {
    const count = Math.floor(total / step + 1e-9)
    const list: { ms: number; pct: number; label: string; minor: boolean }[] = []
    for (let i = 0; i <= count; i++) {
      const ms = Math.min(total, i * step)
      list.push({
        ms,
        pct: (ms / total) * 100,
        label: total < 1000 ? `${Math.round(ms)}ms` : `${Number((ms / 1000).toFixed(2))}s`,
        minor: i % 2 === 1 && i !== count,
      })
    }
    return list
  }, [total, step])

  const rootStyle = useMemo(
    () => ({ '--wt-grid': `${(step / total) * 100}%` }) as CSSProperties,
    [step, total],
  )

  const clampedPos = Number.isFinite(position) ? Math.min(1, Math.max(0, position / total)) : 0
  const playheadStyle = { '--wt-pos': String(clampedPos) } as CSSProperties

  // Reset local view state when the trace changes.
  useEffect(() => {
    if (firstTraceRef.current) {
      firstTraceRef.current = false
      return
    }
    setCollapsed(new Set())
    setQuery('')
    setFilter('all')
    setSearchOpen(false)
  }, [trace.id])

  // Focus the search field whenever it opens.
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  // Slash opens the search field from anywhere outside a text field.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      setSearchOpen(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Expand ancestors of matches whenever the search/filter changes.
  useEffect(() => {
    if (!filterActive) return
    setCollapsed((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const id of visible) {
        if (next.delete(id)) changed = true
      }
      return changed ? next : prev
    })
  }, [filterActive, visible])

  // Keep the selected span visible: expand its ancestors and scroll it into view.
  useEffect(() => {
    const ancestors = getAncestorIds(trace.spans, selected.id)
    if (ancestors.length) {
      setCollapsed((prev) => {
        let changed = false
        const next = new Set(prev)
        for (const id of ancestors) {
          if (next.delete(id)) changed = true
        }
        return changed ? next : prev
      })
    }

    let attempts = 0
    let raf = 0
    const tryScroll = () => {
      if (scrollRowIntoView(scrollRef.current, selected.id) || ++attempts >= 3) return
      raf = requestAnimationFrame(tryScroll)
    }
    raf = requestAnimationFrame(tryScroll)
    return () => cancelAnimationFrame(raf)
  }, [selected.id, trace.spans])

  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
  }

  const seekFromPointer = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    onSeekRef.current(Math.round(ratio * total))
  }

  const seekFromKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const delta = step * (event.shiftKey ? 5 : 1)
    const current = clampedPos * total
    let next: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current + delta
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current - delta
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = total

    if (next === null) return
    event.preventDefault()
    onSeekRef.current(Math.min(total, Math.max(0, Math.round(next))))
  }

  const rowsView = useMemo(
    () => (
      <div className="wt-rows" role="tree" aria-label="Trace spans">
        {rows.map((row) => (
          <Row
            key={row.span.id}
            span={row.span}
            depth={row.depth}
            hasChildren={row.hasChildren}
            expanded={!collapsed.has(row.span.id)}
            selected={selected.id === row.span.id}
            total={total}
            onSelect={selectSpan}
            onToggle={toggleSpan}
          />
        ))}
      </div>
    ),
    [rows, collapsed, selected.id, total, selectSpan, toggleSpan],
  )

  return (
    <section className="wt" style={rootStyle} aria-label="Waterfall">
      <header className="wt-header">
        <h2 className="wt-title">
          <ChartNoAxesGantt size={19} strokeWidth={2.1} aria-hidden="true" />
          Waterfall
        </h2>

        <div className="wt-actions">
          {searchOpen ? (
            <div className="wt-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" className="wt-search-icon" />
              <input
                ref={searchInputRef}
                className="wt-search-input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    closeSearch()
                  }
                }}
                placeholder="Search spans"
                aria-label="Search spans"
                spellCheck={false}
                autoComplete="off"
              />
              <button
                type="button"
                className="wt-search-close"
                aria-label="Close search"
                onClick={closeSearch}
              >
                <X size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="wt-icon-btn"
              aria-label="Search spans"
              title="Search (/)"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          <label className="wt-filter">
            <ListFilter size={13} aria-hidden="true" className="wt-filter-icon" />
            <select
              className="wt-filter-select"
              value={filter}
              onChange={(event) => setFilter(event.target.value as Filter)}
              aria-label="Filter spans"
            >
              {FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown size={12} aria-hidden="true" className="wt-filter-chevron" />
          </label>
        </div>
      </header>

      <div className="wt-scroll" ref={scrollRef}>
        <div className="wt-axis">
          <div className="wt-axis-label">Span name</div>
          <div className="wt-lane wt-axis-lane">
            <div
              className="wt-track wt-axis-track"
              role="slider"
              tabIndex={0}
              aria-label="Seek timeline"
              aria-orientation="horizontal"
              aria-valuemin={0}
              aria-valuemax={Math.round(total)}
              aria-valuenow={Math.round(clampedPos * total)}
              aria-valuetext={time(clampedPos * total)}
              title="Click to seek"
              onClick={seekFromPointer}
              onKeyDown={seekFromKeyboard}
            >
              {ticks.map((tick, index) => (
                <span
                  key={tick.ms}
                  className={`wt-tick${index === 0 ? ' wt-tick--first' : index === ticks.length - 1 ? ' wt-tick--last' : ''}${tick.minor ? ' wt-tick--minor' : ''}`}
                  style={{ left: `${tick.pct}%` }}
                >
                  {tick.label}
                </span>
              ))}
              <span className="wt-axis-pin" style={playheadStyle} aria-hidden="true" />
            </div>
          </div>
        </div>

        {rows.length ? (
          <div className="wt-rows-wrap">
            {rowsView}
            <div className="wt-playhead-layer" aria-hidden="true">
              <div className="wt-playhead-track">
                <span className="wt-playhead" style={playheadStyle} />
              </div>
            </div>
          </div>
        ) : (
          <div className="wt-empty">
            {trace.spans.length ? 'No spans match the current filter.' : 'No spans in this trace.'}
          </div>
        )}
      </div>
    </section>
  )
}
