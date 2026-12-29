import { useState, useEffect } from 'react'
import { Activity, ArrowRight, ChevronDown, RotateCcw, Square, ShieldCheck } from 'lucide-react'
import type { Status } from '../local/pilot'
import type { Report } from '../local/evolve'
import type { Trial } from '../local/judge'
import { headers, local } from './feed'
import type { Connection } from './fixes'
import type { Summary } from './data'
import { exclusion } from './monitor'
import { Progress, WatchPanel, useClock, duration, type Actions } from './WatchPanel'
import './pilot.css'

const empty: Status = {
  running: false,
  remaining: 0,
  until: 0,
  active: null,
  warning: '',
  history: [],
}
const stages = {
  writing: 'Writing a fix',
  baseline: 'Original run',
  candidate: 'Testing the fix',
  checking: 'Verifying',
  kept: 'Kept',
  reverted: 'Rolled back',
  skipped: 'Skipped',
  stopped: 'Stopped',
}
const demoRule =
  'For cart changes, finish related edits before repeating the same test and always check the final result.'
function simulation(slower: boolean): Report {
  const trial = (ms: number, tokens: number, cost: number) => ({
    ms,
    tokens,
    cost,
    errors: 0,
    passed: true,
    model: 'Demo',
  })
  return {
    evidence: '3 test calls · 2 repeated · 0 failed',
    phase: slower ? 'reverted' : 'kept',
    reason: slower
      ? 'The same task took longer. The original instructions stayed in place.'
      : 'Both replays reproduced the original change and improved the measured results.',
    rule: demoRule,
    id: 'demo-cart-before',
    before: [trial(34000, 12000, 0.06), trial(33000, 11800, 0.059)].slice(0, slower ? 1 : 2),
    after: slower
      ? [trial(37000, 9200, 0.046)]
      : [trial(14000, 7400, 0.037), trial(15000, 7500, 0.0375)],
  }
}
async function api(body?: object): Promise<Status> {
  const res = await fetch(
    './api/autopilot',
    body
      ? {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { headers },
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || 'Refresh the local app.')
  return data
}
function measurements(t?: Trial) {
  return !t
    ? 'Waiting'
    : (t.passed ? 'Matched' : 'Mismatch') +
        ' · ' +
        (t.ms / 1000).toFixed(1) +
        's · ' +
        t.tokens.toLocaleString('en-US') +
        ' tokens · ' +
        (t.cost ? '$' + t.cost.toFixed(4) : 'Unpriced') +
        ' · ' +
        t.errors +
        ' errors'
}
function Result({ report: r }: { report: Report }) {
  const pairs = Math.min(r.before.length, r.after.length)
  const delta = (key: 'ms' | 'tokens') => {
    const sum = (a: Trial[]) => a.slice(0, pairs).reduce((n, t) => n + t[key], 0)
    const diff = (sum(r.after) - sum(r.before)) / sum(r.before)
    return diff === 0
      ? 'Unchanged'
      : (diff > 0 ? '+' : '−') + (Math.abs(diff) * 100).toFixed(1) + '%'
  }
  return (
    <div className={'ap-report ' + r.phase} aria-live="polite">
      <div className="ap-title">
        <strong>{stages[r.phase]}</strong>
        <small>{local ? r.id.slice(-6) : 'Simulated task'}</small>
      </div>
      <p>{r.reason}</p>
      {r.evidence && <small>{r.evidence}</small>}
      {pairs > 0 && (
        <div className="ap-delta">
          <span>
            Time <b>{delta('ms')}</b>
          </span>
          <span>
            Tokens <b>{delta('tokens')}</b>
          </span>
          <span>{r.after[0].model}</span>
        </div>
      )}
      {r.rule && <blockquote>{r.rule}</blockquote>}
      {Array.from({ length: Math.max(r.before.length, r.after.length) }, (_, i) => (
        <div className="ap-pair" key={i}>
          <b>Pair {i + 1}</b>
          <span>Before</span>
          <span>{measurements(r.before[i])}</span>
          <span>After</span>
          <span>{measurements(r.after[i])}</span>
        </div>
      ))}
    </div>
  )
}
export function Autopilot({
  state,
  all,
  refresh,
  inspect,
}: { state?: Connection; all: Summary[] } & Actions) {
  const [status, setStatus] = useState(empty),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [show, toggle] = useState(false)
  const [selection, select] = useState('next'),
    [slow, regress] = useState(true)
  const recent = all.filter((s) => s.id.startsWith('omp-') && !exclusion(s)).slice(0, 60)
  const watching = !!(status.remaining || status.running)
  const [disconnected, disconnect] = useState(false)
  const [loaded, load] = useState(false)
  const now = useClock(watching)
  const current = status.history[0]
  const mode = !local
    ? 'Simulation'
    : disconnected
      ? 'Disconnected'
      : !loaded && state?.project
        ? 'Connecting'
        : status.running
          ? 'Working'
          : status.remaining
            ? 'Watching'
            : 'Off'
  useEffect(() => {
    if (!local || !state?.project) return
    let mounted = true,
      timer: number
    async function poll() {
      try {
        const snapshot = await api()
        if (mounted) {
          setStatus(snapshot)
          disconnect(false)
          load(true)
        }
      } catch {
        if (mounted) disconnect(true)
      }
      if (mounted) timer = window.setTimeout(poll, watching || disconnected ? 1300 : 8000)
    }
    if (!busy) void poll()
    return () => {
      mounted = false
      clearTimeout(timer)
    }
  }, [state?.project, busy, watching, disconnected])
  async function act(action: 'start' | 'stop' | 'undo') {
    warn('')
    wait(true)
    try {
      if (local) {
        setStatus(
          await api(
            action === 'start'
              ? selection.startsWith('omp-')
                ? { action: 'run', id: selection }
                : { action: 'watch', limit: selection === 'three' ? 3 : 1 }
              : { action, rule: status.active },
          ),
        )
      } else if (action === 'start') {
        const report = simulation(slow)
        for (const phase of ['writing', 'baseline', 'candidate', 'checking'] as const) {
          setStatus({
            ...status,
            running: true,
            history: [
              {
                ...report,
                phase,
                reason: {
                  writing: 'Analyzing repeated test calls.',
                  baseline: 'Running the same task with the current instructions.',
                  candidate: 'Checking the new instruction on the same files.',
                  checking: 'Comparing the edited files and the time used.',
                }[phase],
                rule: phase === 'writing' ? undefined : report.rule,
                before:
                  phase === 'candidate' || phase === 'checking' ? report.before.slice(0, 1) : [],
                after: phase === 'checking' ? report.after : [],
              },
            ],
          })
          await new Promise((ok) => setTimeout(ok, 680))
        }
        setStatus({ ...empty, history: [report], active: slow ? status.active : demoRule })
      } else setStatus({ ...status, active: null })
      toggle(false)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="ap tt-box">
      <div className="ap-top">
        <div className="ap-title">
          <Activity size={22} />
          <h2>Autopilot</h2>
          <small className={watching && !disconnected ? 'ap-on' : ''}>{mode}</small>
        </div>
        {watching ? (
          local && (
            <button className="tt-btn" disabled={busy} onClick={() => act('stop')}>
              <Square size={14} /> {status.running ? 'Stop replay' : 'Stop watching'}
            </button>
          )
        ) : (
          <button
            className="fx-primary"
            onClick={() => toggle(!show)}
            disabled={busy || disconnected || mode === 'Connecting'}
          >
            {show ? 'Close' : local ? 'Set up Autopilot' : 'Try Autopilot'}
            <ChevronDown size={16} />
          </button>
        )}
      </div>
      {disconnected ? (
        <p role="alert">Connection lost. Status may be out of date. Retrying the local server…</p>
      ) : status.running && current ? (
        <>
          <Progress
            step={
              current.phase === 'writing'
                ? 1
                : current.phase === 'checking'
                  ? current.before.length
                    ? 3
                    : 0
                  : 2
            }
          />
          {local && status.startedAt && (
            <p className="ap-foot">
              Elapsed {duration(now - status.startedAt)} ·{' '}
              {current.before.length + current.after.length} of 4 replays complete · Changes stay in
              memory until verified.
            </p>
          )}
        </>
      ) : status.remaining && status.watch ? (
        <WatchPanel
          {...{ status, now, all, refresh, inspect }}
          watch={status.watch}
          project={state?.project ?? 'your project'}
        />
      ) : status.remaining ? (
        <p>
          Waiting for a new OMP edit in {state?.project}. Refresh the local app for live details.
        </p>
      ) : (
        <p>
          OMP looks for wasted work, writes its own instruction and reruns the edit. It keeps the
          fix only if the files match and performance improves.
        </p>
      )}
      {show && !watching && (
        <div className="ap-settings">
          {local && (!state?.project || !state.available) ? (
            <p>
              Sign in to OMP and start Trace Theater in the project folder with{' '}
              <code>node trace-theater.mjs --repo .</code>
            </p>
          ) : (
            <>
              <label>
                {local ? 'Choose a task in ' + state?.project : 'Choose an example'}
                {local ? (
                  <select value={selection} onChange={(e) => select(e.target.value)}>
                    <option value="next">Watch the next OMP edit</option>
                    <option value="three">Watch up to three OMP edits</option>
                    {recent.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.repo} · {new Date(s.started).toLocaleString()} · {s.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    value={slow ? 'slow' : 'fast'}
                    onChange={(e) => regress(e.target.value === 'slow')}
                  >
                    <option value="slow">The fix makes the task slower</option>
                    <option value="fast">The fix saves time and tokens</option>
                  </select>
                )}
              </label>
              {local ? (
                <>
                  {selection.startsWith('omp-') ? (
                    <p>
                      Check the selected session now. OMP will run only if the original files and
                      the completed edit can be verified.
                    </p>
                  ) : (
                    <p>
                      <strong>This waits for a future edit.</strong> Start a fresh OMP session in{' '}
                      <b>{state?.project}</b> after you click Start watching.{' '}
                      {recent.length
                        ? 'You can also select a saved edit from the list above.'
                        : 'There are no saved single-prompt edits from a main OMP session in this index.'}
                    </p>
                  )}
                  <p>
                    Use a trusted project. OMP sends the task, starting files, project instructions
                    and activity counts to your configured model. Each task can use up to 13 OMP
                    turns plus provider retries and may cost money. Monitoring expires after one
                    hour.
                  </p>
                  <p>
                    Only single-prompt edits with saved file history qualify. Replays can read and
                    edit only the captured files in memory. The agent can automatically update its
                    own section of <b>AGENTS.md</b>. No task commands run.
                  </p>
                </>
              ) : (
                <p>
                  This walkthrough uses synthetic measurements. On your computer OMP can run the
                  same check on local sessions.
                </p>
              )}
              <button className="fx-primary" disabled={busy} onClick={() => act('start')}>
                {local
                  ? selection.startsWith('omp-')
                    ? 'Replay selected edit'
                    : 'Start watching'
                  : 'Run simulation'}
                <ArrowRight size={16} />
              </button>
            </>
          )}
        </div>
      )}
      {status.running && !status.history.length && <p>Analyzing…</p>}
      {status.history[0] && <Result report={status.history[0]} />}
      {status.history.length > 1 && (
        <details>
          <summary>Earlier attempts ({status.history.length - 1})</summary>
          {status.history.slice(1).map((r, i) => (
            <Result key={i} report={r} />
          ))}
        </details>
      )}
      {status.active && (
        <div className="ap-active">
          <div className="ap-title">
            <ShieldCheck size={18} />
            <strong>{local ? 'Active in AGENTS.md' : 'Simulated instruction'}</strong>
          </div>
          <p>{status.active}</p>
          <button className="tt-btn" disabled={watching || busy} onClick={() => act('undo')}>
            <RotateCcw size={15} />
            Remove instruction
          </button>
        </div>
      )}
      {(error || status.warning) && <p role="alert">{error || status.warning}</p>}
      <details>
        <summary>How does it decide?</summary>
        <p>
          Both pairs must reproduce every recorded file, byte for byte. The same model runs twice
          with each set of instructions, swapping the order the second time. No run may get slower,
          use more tokens, cost more or have more errors. At least one total must improve by 5% or
          errors must drop. Zero price estimates mean the provider may be unpriced. Only a winning
          instruction is saved.
        </p>
      </details>
    </section>
  )
}
