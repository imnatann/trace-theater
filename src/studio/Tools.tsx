import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Search,
  Terminal,
  Timer,
  FileText,
  PenLine,
  Globe,
  Braces,
  Network,
  ListChecks,
  ScanSearch,
  CodeXml,
  Wrench,
  X,
} from 'lucide-react'
import type { Summary, Bucket } from './data'
import { combineBuckets } from './aggregate'
const n = (x: number) => x.toLocaleString('en-US')
const time = (ms: number) =>
  ms >= 36e5
    ? Math.floor(ms / 36e5) + 'h ' + Math.floor((ms / 6e4) % 60) + 'm'
    : ms >= 6e4
      ? Math.floor(ms / 6e4) + 'm ' + Math.floor((ms / 1000) % 60) + 's'
      : ms >= 1e3
        ? (ms / 1e3).toFixed(1) + 's'
        : ms > 0
          ? Math.round(ms) + 'ms'
          : '—'
const columns = [
  ['name', 'Tool'],
  ['calls', 'Calls'],
  ['ms', 'Total time'],
  ['measured', 'Measured'],
  ['estimated', 'Inferred'],
  ['errors', 'Errors'],
  ['repeats', 'Repeats'],
] as const
type Order = (typeof columns)[number][0]
export function badge(name: string) {
  const icons = [
    [/bash|command|terminal|shell|exec/, Terminal],
    [/wait|sleep|timeout/, Timer],
    [/read|file|cat/, FileText],
    [/edit|write|patch/, PenLine],
    [/web|url|http|fetch/, Globe],
    [/eval|code|python|script/, Braces],
    [/list|task|todo/, ListChecks],
    [/search|grep|find|glob/, ScanSearch],
    [/mcp|agent/, Network],
    [/dev|test/, CodeXml],
  ] as const
  const i = icons.findIndex(([r]) => r.test(name.toLowerCase()))
  const Icon = icons[i]?.[1] ?? Wrench
  return (
    <i className={'tool-icon tone' + ((i + 10) % 5)}>
      <Icon size={17} />
    </i>
  )
}
export function Tools({ rows, open }: { rows: Summary[]; open: (name: string) => void }) {
  const [sort, order] = useState<Order>('ms'),
    [desc, direction] = useState(true)
  const [query, search] = useState('')
  const [flag, select] = useState('All')
  const tools = combineBuckets(rows.flatMap((s) => s.tools)).map((t) => ({
    ...t,
    estimated: Math.max(0, t.ms - t.measured),
  }))
  const visible = tools
    .filter(
      (t) =>
        t.name.toLowerCase().includes(query.trim().toLowerCase()) &&
        (flag === 'All' || (flag === 'Errors' ? t.errors : t.repeats) > 0),
    )
    .sort(
      (a, b) =>
        (desc ? -1 : 1) * (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]),
    )
  const max = tools.reduce((m, t) => Math.max(t.ms, m), 1)
  function change(key: Order) {
    direction(key === sort ? !desc : key !== 'name')
    order(key)
  }
  function elapsed(t: Bucket) {
    return (
      <div
        className="rk-time"
        title={'Measured ' + time(t.measured) + ' · Inferred ' + time(t.ms - t.measured)}
      >
        <span>{time(t.ms)}</span>
        <div>
          <i style={{ width: (t.measured / max) * 100 + '%' }} />
          <i style={{ width: (Math.max(0, t.ms - t.measured) / max) * 100 + '%' }} />
        </div>
      </div>
    )
  }
  return (
    <section className="tt-box rk">
      <div className="tt-head">
        <h2>
          Tool breakdown <small>{visible.length}</small>
        </h2>
        <div className="rk-tabs">
          {['All', 'Errors', 'Repeats'].map((k) => (
            <button key={k} aria-pressed={flag === k} onClick={() => select(k)}>
              {k}
            </button>
          ))}
        </div>
        <label className="tt-search">
          <Search size={15} />
          <input
            placeholder="Find a tool…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="Clear tool search" onClick={() => search('')}>
              <X size={14} />
            </button>
          )}
        </label>
      </div>
      <label className="rk-mobile">
        Sort by{' '}
        <select
          aria-label="Sort tools"
          value={sort}
          onChange={(e) => change(e.target.value as Order)}
        >
          {columns.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <button aria-label="Reverse tool order" onClick={() => direction(!desc)}>
          {desc ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
        </button>
      </label>
      <div className="tt-table">
        <table>
          <thead>
            <tr>
              {columns.map(([k, label]) => (
                <th key={k} aria-sort={sort === k ? (desc ? 'descending' : 'ascending') : 'none'}>
                  <button onClick={() => change(k)}>
                    {label}
                    {sort === k && (desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                  </button>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((t) => (
              <tr key={t.name} onClick={() => open(t.name)}>
                <td>
                  <button className="tt-name">
                    {badge(t.name)}
                    <span>{t.name}</span>
                  </button>
                </td>
                <td>{n(t.calls)}</td>
                <td>{elapsed(t)}</td>
                <td>{time(t.measured)}</td>
                <td>{time(t.estimated)}</td>
                <td>
                  <span className={t.errors ? 'rk-err' : 'rk-zero'}>{n(t.errors)}</span>
                </td>
                <td className={t.repeats ? '' : 'rk-zero'}>{n(t.repeats)}</td>
                <td>
                  <ChevronRight size={16} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <p className="tt-note">
          No matching tools.{' '}
          <button
            className="tt-link"
            onClick={() => {
              select('All')
              search('')
            }}
          >
            Reset filters
          </button>
        </p>
      )}
      <div className="rk-key">
        <span>Measured</span>
        <span>Inferred</span> Durations add across parallel calls and can overlap.
      </div>
    </section>
  )
}
