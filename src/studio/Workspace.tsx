import { Signal, dayKey } from './Signal'
import { Tools } from './Tools'
import { Jump } from './Jump'
import '@fontsource-variable/space-grotesk'
import { Tracker, type Baseline } from './Tracker'
import { useState, useMemo, useEffect, useRef, type ReactNode } from 'react'
import {
  LayoutDashboard,
  Layers,
  Cpu,
  Terminal,
  Workflow,
  FlaskConical,
  Play,
  GitCompareArrows,
  ArrowUpRight,
  ArrowRight,
  Sun,
  Moon,
  Keyboard,
  Menu,
  X,
  Upload,
  ChevronDown,
  HardDrive,
  FolderGit2,
  CalendarDays,
  RefreshCw,
  ChevronRight,
  Activity,
  Clock3,
  Repeat2,
  CircleAlert,
  Network,
  Copy,
  Check,
  BookOpen,
  Search,
  Download,
  History,
} from 'lucide-react'
import type { Trace } from '../types'
import type { Recording, Summary, Bucket } from './data'
import { useFeed, loadSession, local } from './feed'
import { combineBuckets, summarizeSession } from './aggregate'
import { findings, experiment, type Finding } from './insights'
import { toTrace } from './convert'
import { SessionDetail } from './SessionDetail'
import { ActivityChart } from './ActivityChart'
import './studio.css'
import './console.css'
import { useFixes, FixDialog, FocusFix, Managed, type Review } from './AgentFix'
import { headline } from './fixes'
import { Autopilot } from './Autopilot'

const site = 'https://github.com/imnatann/trace-theater'
const pages = [
  ['overview', 'Overview', LayoutDashboard],
  ['sessions', 'Sessions', Layers],
  ['models', 'Models', Cpu],
  ['tools', 'Tool calls', Terminal],
  ['harnesses', 'Harnesses', Workflow],
  ['experiments', 'Agent fixes', FlaskConical],
  ['replay', 'Replay', Play],
  ['compare', 'Compare', GitCompareArrows],
] as const
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
  .format
const num = (n: number) => Math.round(n).toLocaleString('en-US')
const pct = (a: number, b: number) =>
  b ? ((a / b) * 100).toFixed(1).replace(/\.0$/, '') + '%' : '—'
const time = (ms: number) =>
  ms >= 36e5
    ? Math.floor(ms / 36e5) + 'h ' + Math.floor((ms / 6e4) % 60) + 'm'
    : ms >= 6e4
      ? Math.floor(ms / 6e4) + 'm ' + Math.floor((ms / 1000) % 60) + 's'
      : ms >= 1000
        ? (ms / 1000).toFixed(1) + 's'
        : ms > 0
          ? Math.round(ms) + 'ms'
          : '—'
const stamp = (t: number) =>
  new Date(t).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
const unique = (list: string[]) => Array.from(new Set(list)).sort()
const sum = (items: Summary[], f: (s: Summary) => number) => items.reduce((a, s) => a + f(s), 0)
type Group = 'models' | 'tools' | 'overhead' | 'harness' | 'repo'
type Filter = { group: Group; name: string }
function matches(s: Summary, { group, name }: Filter) {
  return group === 'harness' || group === 'repo'
    ? s[group] === name
    : s[group].some((b) => b.name === name)
}
function groupBy(rows: Summary[], group: Group): Bucket[] {
  return combineBuckets(
    rows.flatMap((s) =>
      group === 'harness' || group === 'repo'
        ? [
            {
              name: s[group],
              calls: 1,
              tokens: s.tokens,
              cache: s.cacheRead + s.cacheWrite,
              ms: s.active,
              measured: s.active,
              repeats: s.repeats,
              errors: s.errors,
            },
          ]
        : s[group],
    ),
  ).sort((a, b) =>
    group === 'tools'
      ? b.ms - a.ms
      : group === 'overhead'
        ? b.tokens - b.cache - (a.tokens - a.cache)
        : b.tokens - a.tokens,
  )
}
type Props = {
  view: string
  navigate: (view: string) => void
  play: (a: Trace, b?: Trace) => void
  theme: () => void
  help: () => void
  open: () => void
  dark: boolean
  children: ReactNode
}

function Selector({
  value,
  list,
  label,
  icon: Icon,
  select,
}: {
  value: string
  list: string[]
  label: string
  icon: typeof Cpu
  select: (s: string) => void
}) {
  return (
    <label className="tt-select">
      <Icon size={15} />
      <span>{value || label}</span>
      <ChevronDown size={13} />
      <select aria-label={label} value={value} onChange={(e) => select(e.target.value)}>
        {label.startsWith('All ') && <option value="">{label}</option>}
        {list.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  )
}
function SessionList({
  rows,
  inspect,
  compare,
}: {
  rows: Summary[]
  inspect: (id: string) => void
  compare: (ids: string[]) => void
}) {
  const [q, query] = useState('')
  const [sort, order] = useState('Newest')
  const [limit, more] = useState(40)
  const [ids, pick] = useState<string[]>([])
  useEffect(() => {
    pick((prev) =>
      prev.every((id) => rows.some((s) => s.id === id))
        ? prev
        : prev.filter((id) => rows.some((s) => s.id === id)),
    )
  }, [rows])
  const sorted = rows.filter((s) =>
    [s.repo, s.harness, s.id, ...[...s.tools, ...s.models, ...s.overhead].map((b) => b.name)].some(
      (value) => value.toLowerCase().includes(q.trim().toLowerCase()),
    ),
  )
  const keys = {
    Tokens: 'tokens',
    'Active time': 'active',
    Errors: 'errors',
    Repeats: 'repeats',
    'Fresh input': 'input',
    Newest: 'started',
  } as const
  const key = keys[sort as keyof typeof keys]
  sorted.sort((a, b) => b[key] - a[key])
  return (
    <section className="tt-box">
      <div className="tt-head">
        <label className="tt-search">
          <Search size={16} />
          <input
            placeholder="Search sessions, models, tools…"
            aria-label="Search sessions"
            value={q}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <Selector
          value={sort}
          list={['Newest', 'Active time', 'Tokens', 'Fresh input', 'Errors', 'Repeats']}
          icon={History}
          label="Sort sessions"
          select={(s) => order(s || 'Newest')}
        />
        <button className="tt-btn hot" disabled={ids.length !== 2} onClick={() => compare(ids)}>
          <GitCompareArrows size={16} />
          Compare {ids.length}/2
        </button>
      </div>
      <div className="tt-table runs-table">
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Repository</th>
              <th>Started</th>
              <th>Model</th>
              <th>Active</th>
              <th>Tokens</th>
              <th>Calls</th>
              <th>Errors</th>
              <th>Repeats</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((s) => (
              <tr key={s.id} onClick={() => inspect(s.id)}>
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    aria-label={'Select ' + s.id}
                    type="checkbox"
                    disabled={ids.length === 2 && !ids.includes(s.id)}
                    checked={ids.includes(s.id)}
                    onChange={() =>
                      pick(ids.includes(s.id) ? ids.filter((id) => id !== s.id) : [...ids, s.id])
                    }
                  />
                </td>
                <td>
                  <button className="tt-name">{s.repo}</button>
                  <small>
                    {s.harness} {s.parent ? '· Child' : ''} · {s.id.slice(-6)}
                  </small>
                </td>
                <td>{stamp(s.started)}</td>
                <td>{s.models[0]?.name ?? '—'}</td>
                <td>{time(s.active)}</td>
                <td title={num(s.tokens)}>
                  {compact(s.tokens)}
                  {s.partial ? '*' : ''}
                </td>
                <td>{num(s.calls)}</td>
                <td className={s.errors ? 'tt-warn' : ''}>{s.errors}</td>
                <td>{s.repeats}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tt-head">
        {Math.min(limit, sorted.length)} of {sorted.length} sessions{' '}
        {sorted.length > limit && (
          <button className="tt-link" onClick={() => more(limit + 50)}>
            Show more
          </button>
        )}
        {ids.length > 0 && (
          <button className="tt-link" onClick={() => pick([])}>
            Clear selection
          </button>
        )}
      </div>
    </section>
  )
}

function Breakdown({
  rows,
  title,
  group,
  filter,
}: {
  rows: Summary[]
  title: string
  group: Exclude<Group, 'tools'>
  filter: (f: Filter) => void
}) {
  const buckets = groupBy(rows, group),
    grouped = group === 'harness' || group === 'repo'
  const amount = (b: Bucket) => (group === 'overhead' ? b.tokens - b.cache : b.tokens)
  if (!buckets.length)
    return <div className="tt-box tt-head">No {title.toLowerCase()} recorded</div>
  return (
    <section className="tt-box">
      <div className="tt-head">
        <h2>{title}</h2>
        <span>{buckets.length} total</span>
      </div>
      <div className={'tt-table bucket-table' + (grouped ? ' grouped' : '')}>
        <table>
          <thead>
            <tr>
              <th>{title}</th>
              <th>{grouped ? 'Sessions' : 'Calls'}</th>
              <th>{grouped ? 'Active time' : 'Total time'}</th>

              <>
                <th>Tokens</th>
                <th>Uncached¹</th>
                <th>Cached</th>
              </>
              {grouped ? (
                <>
                  <th>Tool errors</th>
                  <th>Repeats</th>
                </>
              ) : (
                <th>Tokens / call</th>
              )}
              <th />
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.name} onClick={() => filter({ group, name: b.name })}>
                <td>
                  <button className="tt-name">{b.name}</button>
                  <div className="tt-meter">
                    <i style={{ width: pct(amount(b), amount(buckets[0]) || 1) }} />
                  </div>
                </td>
                <td>{num(b.calls)}</td>
                <td>{time(b.ms)}</td>

                <>
                  <td title={num(b.tokens)}>{compact(b.tokens)}</td>
                  <td title={num(b.tokens - b.cache)}>
                    {compact(Math.max(0, b.tokens - b.cache))}
                  </td>
                  <td>{pct(b.cache, b.tokens)}</td>
                </>
                {grouped ? (
                  <>
                    <td className={b.errors ? 'tt-warn' : ''}>{num(b.errors)}</td>
                    <td>{num(b.repeats)}</td>
                  </>
                ) : (
                  <td>{num(b.tokens / b.calls)}</td>
                )}
                <td>
                  <ChevronRight size={15} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tt-note">
        ¹ Total minus reported cache reads and writes. Select a row to see matching sessions.
      </p>
    </section>
  )
}

function Ideas({
  items,
  rows,
  inspect,
  expand,
  review,
  track,
}: {
  items: Finding[]
  rows: Summary[]
  inspect: (id: string, f: Finding) => void
  review?: Review
  track?: (f: Finding) => void
  expand?: () => void
}) {
  const [copied, set] = useState('')
  async function copy(f: Finding) {
    const text = experiment(rows, f)
    try {
      await navigator.clipboard.writeText(text)
      set(f.kind)
      setTimeout(() => set(''), 2000)
    } catch {
      window.prompt('Copy experiment', text)
    }
  }
  return (
    <section className="tt-box tt-ideas">
      <div className="tt-head">
        <h2>{expand ? 'Where to start' : 'Sessions worth checking'}</h2>
        {expand && (
          <button className="tt-link" onClick={expand}>
            Autopilot <ArrowRight size={14} />
          </button>
        )}
      </div>
      {!items.length && (
        <p className="tt-note">No signals in these sessions. Try a wider date range.</p>
      )}
      {items.slice(0, expand ? 3 : items.length).map((f) => {
        const session = rows.find((s) => s.id === f.sessionId)!
        const info = headline(f, session)
        const Icon = {
          failures: CircleAlert,
          repeats: Repeat2,
          latency: Clock3,
          overhead: Network,
          context: Layers,
        }[f.kind]
        return (
          <div key={f.kind} className={'tt-signal ' + f.kind}>
            <button className="tt-row" onClick={() => inspect(f.sessionId, f)}>
              <i>
                <Icon size={17} />
              </i>
              <span>
                <strong>{info.title}</strong>
                <small>
                  {session.repo} · {session.harness} · {stamp(session.started)}
                </small>
              </span>
              <ChevronRight size={16} />
            </button>
            {!expand && (
              <div className="tt-test">
                <p>{info.why}</p>
                <button className="fx-primary" onClick={() => review?.(session, f)}>
                  {local ? 'Review agent fix' : 'Try agent fix'} <ArrowRight size={14} />
                </button>
                <button className="tt-btn" onClick={() => track?.(f)}>
                  Set baseline
                </button>
                <button className="tt-btn" onClick={() => copy(f)}>
                  {copied === f.kind ? <Check size={15} /> : <Copy size={15} />}
                  {copied === f.kind ? 'Copied' : 'Copy experiment'}
                </button>
                <button className="tt-link" onClick={() => inspect(f.sessionId, f)}>
                  Inspect session <ArrowRight size={14} />
                </button>
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}

function Overview({
  rows,
  filter,
  inspect,
  go,
  items,
}: {
  rows: Summary[]
  filter: (f: Filter) => void
  inspect: (id: string, f: Finding) => void
  go: (s: string) => void
  items: Finding[]
}) {
  const models = groupBy(rows, 'models'),
    tokens = sum(rows, (s) => s.tokens)
  return (
    <>
      <div className="tt-split">
        <Ideas rows={rows} items={items} inspect={inspect} expand={() => go('experiments')} />
        <section className="tt-box tt-models">
          <div className="tt-head">
            <h2>Tokens by model</h2>
            <button className="tt-link" onClick={() => go('models')}>
              Details <ArrowRight size={14} />
            </button>
          </div>
          <div className="tt-stripe" aria-hidden>
            {models.map((b, i) => (
              <i
                key={b.name}
                className={'t' + Math.min(i, 4)}
                style={{ width: pct(b.tokens, tokens || 1) }}
              />
            ))}
          </div>
          {models.slice(0, 5).map((b, i) => (
            <button
              key={b.name}
              className="tt-model"
              onClick={() => filter({ group: 'models', name: b.name })}
            >
              <i className={'t' + i} />
              <span>{b.name}</span>
              <b>{compact(b.tokens)}</b>
              <small>{pct(b.tokens, tokens)}</small>
            </button>
          ))}
          {models.length > 5 && (
            <button className="tt-link" onClick={() => go('models')}>
              + {models.length - 5} more models
            </button>
          )}
        </section>
      </div>
    </>
  )
}

export function Workspace({ view, navigate, play, theme, help, open, dark, children }: Props) {
  const { index, refresh, offline } = useFeed()
  const fix = useFixes()
  const [repo, setRepo] = useState(''),
    [harness, setHarness] = useState(''),
    [range, setRange] = useState('Last 14 days'),
    [scope, setScope] = useState('')
  const [jump, openJump] = useState(false)
  const [day, pin] = useState<number | null>(null)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        openJump(true)
      } else if (e.key === 'Escape') toggle(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => pin(null), [repo, harness, scope, range])
  const [drawer, toggle] = useState(false)
  const [focus, focusOn] = useState<Filter>()
  const [initial, context] = useState<Finding>()
  const [baseline, setBaseline] = useState<Baseline>()
  function track(before: Summary, focus?: Finding) {
    setBaseline({ before, focus, since: Date.now() })
    go('experiments')
  }
  useEffect(() => {
    if (fix.picked && fix.result && fix.result.rule !== 'skip') {
      setBaseline({ before: fix.picked.s, focus: fix.picked.f, since: Date.now() })
    }
  }, [fix.result, fix.picked])
  const [detail, show] = useState<Recording>()
  const [revealed, reveal] = useState(false)
  const [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const request = useRef(0)
  function reset() {
    request.current++
    show(undefined)
    reveal(false)
    warn('')
    wait(false)
    toggle(false)
  }
  useEffect(() => {
    reset()
    window.scrollTo(0, 0)
    if (view !== 'sessions') focusOn(undefined)
    if (view !== 'sessions') pin(null)
  }, [view])
  function go(next: string) {
    reset()
    focusOn(undefined)
    navigate(next)
    window.scrollTo(0, 0)
  }
  function filter(f: Filter) {
    go('sessions')
    focusOn(f)
  }
  async function read(ids: string[], chat = false, compare = false) {
    const seq = ++request.current
    wait(true)
    warn('')
    try {
      const [a, b] = await Promise.all(ids.map((id) => loadSession(id, chat)))
      if (seq !== request.current) return
      if (compare) {
        play(toTrace(a), toTrace(b))
        return
      }
      show(a)
      reveal(chat)
      if (!chat) window.scrollTo(0, 0)
    } catch {
      if (seq === request.current)
        warn('Unable to read this session. Refresh the index and try again.')
    } finally {
      if (seq === request.current) wait(false)
    }
  }
  const inspect = (id: string, f?: Finding) => {
    context(f)
    void read([id])
  }
  const all = index.sessions
  const days = Number(range.split(' ')[1]),
    until = index.updated || Date.now()
  const rows = useMemo(() => {
    const start = new Date(until)
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - days + 1)
    return all.filter(
      (s) =>
        s.started >= +start &&
        s.started <= until &&
        (!scope || !!s.parent === (scope === 'Child agents')) &&
        (!repo || s.repo === repo) &&
        (!harness || s.harness === harness),
    )
  }, [all, days, until, repo, harness, scope])
  const subset = useMemo(
    () => (day === null ? rows : rows.filter((s) => dayKey(s.started) === day)),
    [rows, day],
  )
  const items = useMemo(() => findings(subset), [subset])
  const sample = subset.find((s) => s.id === 'demo-cart-before')
  const best =
    (sample && findings([sample]).find((f) => f.kind === 'repeats')) ??
    items.find((f) => f.kind === 'repeats') ??
    items.find((f) => f.kind === 'failures') ??
    items[0]
  const selected = best && subset.find((s) => s.id === best.sessionId)
  const current = pages.find((p) => p[0] === view) ?? pages[0]
  const detailSummary = useMemo(() => detail && summarizeSession(detail), [detail])
  const sessionItems = detailSummary ? findings([detailSummary]) : []
  const detailFinding =
    initial ??
    sessionItems.find((f) => f.kind === 'failures' || f.kind === 'repeats') ??
    sessionItems[0]
  const related = detail ? all.filter((s) => s.id === detail.parent || s.parent === detail.id) : []
  const totals = [
    ['Fresh input', sum(rows, (s) => s.input)],
    ['Output', sum(rows, (s) => s.output)],
    ['Cache read', sum(rows, (s) => s.cacheRead)],
    ['Cache write', sum(rows, (s) => s.cacheWrite)],
    ['Background', sum(rows, (s) => s.backgroundTokens)],
  ] as const
  const status = offline
    ? 'Disconnected'
    : local
      ? index.scanning
        ? 'Indexing ' + index.scanned + ' / ' + index.total
        : 'Local index'
      : 'Demo data'
  return (
    <div className={'tt-shell' + (children ? ' cinema' : '') + (drawer ? ' menu-open' : '')}>
      {fix.picked && (
        <FixDialog
          fix={fix}
          watch={(s, f) => {
            if (baseline?.before.id === s.id) go('experiments')
            else track(s, f)
          }}
        />
      )}
      {jump && (
        <Jump rows={subset} pages={pages} close={() => openJump(false)} go={go} inspect={inspect} />
      )}
      {drawer && (
        <button className="tt-shade" aria-label="Close menu" onClick={() => toggle(false)} />
      )}
      <div className="tt-side">
        <button className="tt-brand" onClick={() => go('overview')}>
          <img width="30" height="30" src="./mark.svg" alt="" />
          <span>Trace Theater</span>
        </button>
        <nav aria-label="Workspace">
          {pages.map(([id, label, Icon], i) => (
            <div key={id}>
              {[0, 2, 6].includes(i) && (
                <div className="tt-caption">
                  {i === 0 ? 'Workspace' : i === 2 ? 'Analysis' : 'Trace viewer'}
                </div>
              )}
              <button aria-pressed={current[0] === id} onClick={() => go(id)} title={label}>
                <Icon size={17} />
                {label}
                {i === 5 && items.length > 0 && <small>{items.length}</small>}
              </button>
            </div>
          ))}
        </nav>
        <div className="tt-bottom">
          <svg viewBox="0 0 196 96" aria-hidden className="tt-orbit">
            {Array.from({ length: 29 }, (_, i) => (
              <ellipse
                key={i}
                cx={56 + i * 3}
                cy={52 - 8 * Math.sin(i * 0.17)}
                rx="25"
                ry="39"
                transform={
                  'rotate(' +
                  (18 + i * 4.2) +
                  ' ' +
                  (56 + i * 3) +
                  ' ' +
                  (52 - 8 * Math.sin(i * 0.17)) +
                  ')'
                }
              />
            ))}
          </svg>
          {!local && (
            <a
              className="tt-local"
              href={site + '/releases/latest'}
              target="_blank"
              rel="noreferrer"
            >
              <Download size={16} />
              Run locally <ArrowUpRight size={14} />
            </a>
          )}
          <a href={site + '#readme'} target="_blank" rel="noreferrer">
            <BookOpen size={16} />
            Documentation
          </a>
          <a href={site} target="_blank" rel="noreferrer">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M12 .6a11.7 11.7 0 0 0-3.7 22.8c.6.1.8-.3.8-.6v-2.3c-3.3.7-4-1.4-4-1.4-.5-1.3-1.3-1.7-1.3-1.7-1.1-.8.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.6-.3-5.3-1.3-5.3-5.8 0-1.3.4-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11.2 11.2 0 0 1 5.8 0C17.2 5 18.2 5.3 18.2 5.3c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.5-2.7 5.5-5.3 5.8.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.7 11.7 0 0 0 12 .6Z" />
            </svg>
            GitHub <small>v0.5.1</small>
          </a>
        </div>
      </div>
      <div className="tt-body">
        <div className="tt-top">
          <button className="tt-menu" aria-label="Menu" onClick={() => toggle(!drawer)}>
            <Menu size={18} />
          </button>
          <button className="quick" aria-label="Quick search" onClick={() => openJump(true)}>
            <Search size={17} />
            <span>Search workspace</span>
            <kbd>Ctrl K</kbd>
          </button>
          <span
            className={'tt-status' + (local && !offline ? ' live' : '')}
            title={
              local
                ? 'Session metadata on this machine only'
                : 'Synthetic sessions. Download the local app for your own history.'
            }
          >
            <i />
            {status}
          </span>
          {local && (
            <button aria-label="Refresh index" title="Refresh index" onClick={refresh}>
              <RefreshCw size={16} />
            </button>
          )}
          {view === 'replay' && (
            <button aria-label="Keyboard shortcuts" onClick={help}>
              <Keyboard size={18} />
            </button>
          )}
          <button aria-label="Switch theme" title="Switch theme" onClick={theme}>
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button className="tt-btn" onClick={open}>
            <Upload size={15} />
            Import trace
          </button>
        </div>
        {children ?? (
          <main className="tt-main">
            {(error || offline) && (
              <div className="tt-box tt-head" role="alert">
                {error || 'Local server disconnected. Showing the last available index.'}
                <button onClick={refresh}>Retry</button>
              </div>
            )}
            {busy && <span role="status">Loading session…</span>}
            {detail && detailSummary ? (
              <>
                {detailFinding && (
                  <FocusFix s={detailSummary} f={detailFinding} review={fix.review} />
                )}
                <SessionDetail
                  key={detail.id}
                  initial={initial}
                  baseline={() => track(detailSummary, initial)}
                  recording={detail}
                  summary={detailSummary}
                  onReplay={() => play(toTrace(detail))}
                  onReveal={() => void read([detail.id], !revealed)}
                  onBack={reset}
                  canReveal={!detail.id.startsWith('traces-')}
                  revealed={revealed}
                />
                {related.length > 0 && (
                  <section className="tt-box">
                    <div className="tt-head">
                      <h2>Linked sessions</h2>
                    </div>
                    {related.map((s) => (
                      <button className="tt-row" key={s.id} onClick={() => inspect(s.id)}>
                        {s.id === detail.parent ? 'Parent' : 'Child'} · {s.repo} ·{' '}
                        {stamp(s.started)} · {compact(s.tokens)} tokens
                        <ChevronRight size={14} />
                      </button>
                    ))}
                  </section>
                )}
              </>
            ) : (
              <>
                <div className="tt-title">
                  <h1>{current[1]}</h1>
                  <div>
                    <Selector
                      icon={FolderGit2}
                      label="All repositories"
                      value={repo}
                      list={unique(all.map((s) => s.repo))}
                      select={setRepo}
                    />
                    <Selector
                      icon={Workflow}
                      label="All harnesses"
                      value={harness}
                      list={unique(all.map((s) => s.harness))}
                      select={setHarness}
                    />
                    <Selector
                      icon={Network}
                      label="All sessions"
                      value={scope}
                      list={['Top level', 'Child agents']}
                      select={setScope}
                    />
                    <Selector
                      icon={CalendarDays}
                      label="Date range"
                      value={range}
                      list={[
                        'Last 7 days',
                        'Last 14 days',
                        'Last 30 days',
                        'Last 90 days',
                        'Last 365 days',
                      ]}
                      select={setRange}
                    />
                  </div>
                </div>
                {current[0] === 'experiments' && (
                  <>
                    <Autopilot state={fix.state} all={all} refresh={refresh} inspect={inspect} />
                    <Managed fix={fix} />
                  </>
                )}
                {['tools', 'overview'].includes(current[0]) && best && selected && (
                  <FocusFix s={selected} f={best} review={fix.review} />
                )}
                {current[0] === 'sessions' && (
                  <p className="fx-hint">
                    Each row is one conversation with your coding agent. Open a row to see what it
                    did, or select two to compare.
                  </p>
                )}
                {current[0] === 'models' && (
                  <p className="fx-hint">
                    Tokens measure how much text the model handles. Cached tokens come from earlier
                    work and can cost less.
                  </p>
                )}
                {current[0] === 'harnesses' && (
                  <p className="fx-hint">
                    A harness is the app that runs your coding agent, such as OMP, Claude Code or
                    Codex CLI.
                  </p>
                )}
                {(current[0] === 'tools' || current[0] === 'overview') && rows.length > 0 && (
                  <Signal
                    key={current[0]}
                    tools={current[0] === 'tools'}
                    rows={rows}
                    days={days}
                    until={until}
                    pinned={day}
                    pin={pin}
                  />
                )}
                {current[0] === 'overview' && rows.length > 0 && (
                  <p className="fx-hint">
                    Tokens measure how much text your agent processes. Choose a metric, then select
                    a day on the chart to see what happened.
                  </p>
                )}
                {current[0] === 'tools' && rows.length > 0 && (
                  <p className="fx-hint">
                    Tool calls are actions like reading a file or running a test. Select a row to
                    find the sessions that used it.
                  </p>
                )}
                {!rows.length ? (
                  <section className="tt-box tt-head">
                    <HardDrive />
                    {index.scanning
                      ? 'Reading local activity…'
                      : all.length
                        ? 'No sessions here. Try another repository or date range.'
                        : 'No active sessions found. Check the source directories and run a task in your harness.'}
                    <button
                      className="tt-link"
                      onClick={() => {
                        setRange('Last 365 days')
                        setHarness('')
                        setRepo('')
                        setScope('')
                        refresh()
                      }}
                    >
                      Reset & refresh
                    </button>
                  </section>
                ) : current[0] === 'sessions' ? (
                  <>
                    {day !== null && (
                      <button className="tt-btn" onClick={() => pin(null)}>
                        {new Date(day).toLocaleDateString()} <X size={14} />
                      </button>
                    )}
                    {focus && (
                      <button className="tt-btn" onClick={() => focusOn(undefined)}>
                        {focus.name}
                        <X size={15} />
                      </button>
                    )}
                    <SessionList
                      key={[repo, harness, range, scope, focus?.name].join(':')}
                      rows={focus ? subset.filter((s) => matches(s, focus)) : subset}
                      inspect={inspect}
                      compare={(ids) => void read(ids, false, true)}
                    />
                  </>
                ) : current[0] === 'experiments' ? (
                  <>
                    {' '}
                    {baseline && (
                      <Tracker
                        key={baseline.since}
                        baseline={baseline}
                        all={all}
                        stop={() => setBaseline(undefined)}
                        compare={(ids) => void read(ids, false, true)}
                      />
                    )}
                    <Ideas
                      review={fix.review}
                      items={items}
                      rows={rows}
                      inspect={inspect}
                      track={(f) =>
                        track(
                          rows.find((s) => s.id === f.sessionId)!,
                          f,
                        )
                      }
                    />
                  </>
                ) : current[0] === 'models' ? (
                  <>
                    <section className="tt-box tt-stats">
                      {totals.map(([label, value]) => (
                        <div key={label}>
                          <span>{label}</span>
                          <b title={num(value)}>{compact(value)}</b>
                        </div>
                      ))}
                    </section>
                    <section className="tt-box tt-plot">
                      <h2>Token usage</h2>
                      <ActivityChart sessions={rows} days={days} until={until} />
                    </section>
                    <Breakdown title="Models" group="models" rows={rows} filter={filter} />
                    <Breakdown
                      title="Background tasks"
                      group="overhead"
                      rows={rows}
                      filter={filter}
                    />
                  </>
                ) : current[0] === 'tools' ? (
                  <Tools rows={subset} open={(name) => filter({ name, group: 'tools' })} />
                ) : current[0] === 'harnesses' ? (
                  <>
                    <Breakdown title="Harnesses" group="harness" rows={rows} filter={filter} />
                    <Breakdown title="Repositories" group="repo" rows={rows} filter={filter} />
                    <div className="tt-help">
                      Read OMP, Claude Code and Codex CLI together with{' '}
                      <code>node trace-theater.mjs --omp --claude --codex</code>. Add{' '}
                      <code>--traces DIR</code> for other harnesses.{' '}
                      <a href={site + '#readme'} rel="noreferrer" target="_blank">
                        Setup guide ↗
                      </a>
                    </div>
                  </>
                ) : (
                  <Overview {...{ rows: subset, items, filter, inspect, go }} />
                )}
                <div className="tt-foot">
                  <Activity size={14} />
                  {local
                    ? num(all.length) +
                      ' active sessions indexed · ' +
                      num(index.skipped) +
                      ' files or sources excluded'
                    : 'Synthetic sessions'}{' '}
                  · Days use session start · Times include estimates{' '}
                  {rows.some((s) => s.partial) && ' · * Partial token data'}
                </div>
              </>
            )}
          </main>
        )}
      </div>
    </div>
  )
}
