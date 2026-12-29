import { uncachedBackground } from './insights'
import { useState } from 'react'
import type { Summary } from './data'
import type { Finding } from './insights'
import { GitCompareArrows, X } from 'lucide-react'

export interface Baseline {
  before: Summary
  focus?: Finding
  since: number
}
const when = (s: Summary) => new Date(s.started).toLocaleString() + ' · ' + s.id.slice(-6)
const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format

function metric(s: Summary, f: Finding) {
  const tool = s.tools.find((b) => b.name === f.subject)
  if (f.kind === 'latency') return tool?.ms === undefined ? undefined : tool.ms / 1000
  if (f.kind === 'failures') {
    const calls = f.subject ? tool?.calls : s.calls
    return calls ? ((tool?.errors ?? s.errors) / calls) * 100 : undefined
  }
  if (f.kind === 'overhead') {
    const purpose = s.overhead.find((b) => b.name === f.subject)
    const total = uncachedBackground(s)
    return total
      ? (Math.max(0, (purpose?.tokens ?? 0) - (purpose?.cache ?? 0)) / total) * 100
      : undefined
  }
  if (f.kind === 'repeats') return f.subject ? tool?.repeats : s.repeats
  return s.partial ? undefined : s.input
}

export function Tracker({
  baseline,
  all,
  stop,
  compare,
}: {
  baseline: Baseline
  all: Summary[]
  stop: () => void
  compare: (ids: string[]) => void
}) {
  const { before, focus, since } = baseline
  const [choice, choose] = useState('')
  const matches = all.filter(
    (s) =>
      s.repo === before.repo &&
      s.harness === before.harness &&
      s.id !== before.id &&
      !!s.parent === !!before.parent,
  )
  const after = choice
    ? matches.find((s) => s.id === choice)
    : matches.find((s) => s.started >= since)
  const fields: [string, (s: Summary) => number | undefined][] = [
    ['Active seconds', (s) => (s.active ? s.active / 1000 : undefined)],
    ['Total tokens', (s) => (s.partial ? undefined : s.tokens)],
    ['Fresh input', (s) => (s.partial ? undefined : s.input)],
    ['Tool errors', (s) => s.errors],
    ['Repeats', (s) => s.repeats],
  ]
  if (focus)
    fields.unshift([
      focus.metric +
        { latency: ' (s)', overhead: ' (%)', failures: ' (%)', context: '', repeats: '' }[
          focus.kind
        ],
      (s) => metric(s, focus),
    ])
  const current = all.find((s) => s.id === before.id)
  const changed =
    !current ||
    current.ended !== before.ended ||
    current.tokens !== before.tokens ||
    current.calls !== before.calls
  return (
    <section className="tt-box">
      <div className="tt-head">
        <h2>
          Baseline · {before.repo} / {before.harness}
        </h2>
        <button aria-label="Clear baseline" onClick={stop}>
          <X size={17} />
        </button>
      </div>
      <div className="tt-note">
        Run the same task again in a new {before.parent ? 'child' : 'top-level'} session. This tab
        watches for the latest matching repository and harness. Check that the tasks and outputs
        match before judging the change.
      </div>
      <div className="tt-head">
        A · {when(before)}
        <select
          aria-label="Candidate run"
          className="tt-select"
          value={choice}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">
            {after && !choice ? 'New run · ' + when(after) : 'Watch for new sessions'}
          </option>
          {matches.map((s) => (
            <option key={s.id} value={s.id}>
              B · {when(s)}
            </option>
          ))}
        </select>
        <button
          className="tt-btn hot"
          disabled={!after || changed}
          onClick={() => after && compare([before.id, after.id])}
        >
          <GitCompareArrows size={15} />
          Compare runs
        </button>
      </div>
      {changed && (
        <p className="tt-note">
          The source session changed. Set a new baseline to compare the full traces.
        </p>
      )}
      <div className="tt-table">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Baseline</th>
              <th>Candidate</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {fields.map(([label, fn]) => {
              const a = fn(before),
                b = after && fn(after)
              return (
                <tr key={label} style={{ cursor: 'default' }}>
                  <td>{label}</td>
                  <td>{a === undefined ? '—' : numbers(a)}</td>
                  <td>{b === undefined ? '—' : numbers(b)}</td>
                  <td>
                    {a === undefined || b === undefined ? '—' : (b > a ? '+' : '') + numbers(b - a)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
