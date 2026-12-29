import { uncachedBackground } from './insights'
import { local } from './feed'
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
  const [choice, choose] = useState(before.id === 'demo-cart-before' ? 'demo-cart-after' : '')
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
    ['New input tokens', (s) => (s.partial ? undefined : s.input)],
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
          Before the change · {before.repo} / {before.harness}
        </h2>
        <button aria-label="Clear baseline" onClick={stop}>
          <X size={17} />
        </button>
      </div>
      <div className="tt-note">
        {before.id === 'demo-cart-before'
          ? 'Example only. Both runs fixed the cart bug and passed 12 tests. The second ran the tests once instead of three times.'
          : !local
            ? 'Choose another sample run in this project. The demo cannot watch your computer.'
            : 'Repeat the task in a fresh session. This tab watches for a new run in the same project and agent app. Check that both runs completed the same task correctly.'}
        {after && !changed && (
          <div className="fx-result">
            {before.active > 0 && after.active > 0 && (
              <b>
                {numbers(Math.abs(before.active - after.active) / 1000)}s{' '}
                {before.active === after.active
                  ? 'difference'
                  : before.active > after.active
                    ? 'less active time'
                    : 'more active time'}
              </b>
            )}
            {!before.partial && !after.partial && (
              <b>
                {numbers(Math.abs(before.tokens - after.tokens))}{' '}
                {before.tokens === after.tokens
                  ? 'token difference'
                  : before.tokens > after.tokens
                    ? 'fewer tokens'
                    : 'more tokens'}
              </b>
            )}
            <b>
              {numbers(after.errors)} tool {after.errors === 1 ? 'error' : 'errors'} after
            </b>
          </div>
        )}
      </div>
      <div className="tt-head fx-compare">
        A · {when(before)}
        <select
          aria-label="Candidate run"
          className="tt-select"
          value={choice}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">
            {after && !choice
              ? 'New run · ' + when(after)
              : local
                ? 'Watch for new sessions'
                : 'Choose another sample'}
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
              <th>Before</th>
              <th>After</th>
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
