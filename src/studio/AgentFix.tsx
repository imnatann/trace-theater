import { useEffect, useState, useRef } from 'react'
import {
  Bot,
  ArrowRight,
  Check,
  Undo2,
  X,
  LoaderCircle,
  Waypoints,
  ShieldCheck,
} from 'lucide-react'
import type { Finding } from './insights'
import type { Summary } from './data'
import { local, headers, loadSession } from './feed'
import type { Activity } from './data'
import {
  choices,
  rules,
  headline,
  target,
  type Connection,
  type Decision,
  type Applied,
} from './fixes'
import './fixes.css'

type Picked = { s: Summary; f: Finding }
export type Review = (s: Summary, f: Finding) => void
const download =
  'https://github.com/imnatann/trace-theater/releases/latest/download/trace-theater.mjs'

async function call(body?: object) {
  const res = await fetch(
    './api/fixes',
    body
      ? {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { headers },
  )
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).error ||
        'Cannot connect to Trace Theater. Refresh the local app.',
    )
  return res.json()
}
export function useFixes() {
  const [state, set] = useState<Connection | undefined>(
    local ? undefined : { project: 'Example', active: [], available: true },
  )
  const [picked, pick] = useState<Picked>()
  const [error, warn] = useState('')
  const [pending, wait] = useState(false)
  const [result, show] = useState<Decision>()
  const [undone, undoNotice] = useState(false)
  useEffect(() => {
    if (local)
      call()
        .then(set)
        .catch(() =>
          warn('Unable to check the local connection. Restart with the latest download.'),
        )
  }, [])
  function review(s: Summary, f: Finding) {
    pick({ s, f })
    show(undefined)
    undoNotice(false)
    warn('')
  }
  async function undo(change: Applied) {
    if (!state) return
    wait(true)
    warn('')
    try {
      set(
        local
          ? (await call({ action: 'undo', ...change })).state
          : { ...state, active: state.active.filter((x) => x !== change) },
      )
      if (picked) {
        undoNotice(true)
        show(undefined)
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function run() {
    if (!picked || !state) return
    const { s, f } = picked
    const file = target(s)
    wait(true)
    warn('')
    undoNotice(false)
    try {
      if (local) {
        const data = await call({
          action: 'apply',
          id: s.id,
          kind: f.kind,
          subject: f.subject ?? '',
          file,
          ended: s.ended,
          calls: s.calls,
        })
        set(data.state)
        show(data.result)
      } else {
        await new Promise((resolve) => setTimeout(resolve, 650))
        const rule = choices(f.kind, f.subject)[0]
        const reason = {
          reuse:
            'A repeat may be avoidable when nothing changed. Check the data before reusing a result.',
          retry: 'Retrying a failed call with the same inputs may lead to another failure.',
          narrow: 'Smaller searches can return the relevant files sooner.',
          context: 'Reading only relevant sections can reduce how much text the agent processes.',
          background: 'Recreating the same summary may use extra tokens.',
          tests: 'Related edits can share a test run when no intermediate check is required.',
          wait: 'Checking too often can add unnecessary calls.',
        }[rule]
        set({ ...state, active: [...state.active, { file, rule }] })
        show({ rule, reason })
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return {
    state,
    picked,
    review,
    close: () => pick(undefined),
    result,
    undone,
    error,
    run,
    undo,
    pending,
  }
}
type Fixes = ReturnType<typeof useFixes>

export function FocusFix({ s, f, review }: { s: Summary; f: Finding; review: Review }) {
  const info = headline(f, s)
  return (
    <section className="fx-lead">
      <div className="fx-mark">
        <Waypoints size={24} />
      </div>
      <div>
        <div className="fx-meta">
          {s.repo} <span> / </span> {s.harness} <span> / </span>{' '}
          {new Date(s.started).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        </div>
        <h2>{info.title}</h2>
        <p>{info.why}</p>
      </div>
      <button className="fx-primary" onClick={() => review(s, f)}>
        <Bot size={19} />
        {local ? 'Review agent fix' : 'Try agent fix'}
        <ArrowRight size={16} />
      </button>
    </section>
  )
}

function Setup({ state }: { state?: Connection }) {
  return (
    <div className="fx-setup">
      <b>
        {local && !state?.available ? 'Install OMP to use agent fixes' : 'Connect your project'}
      </b>
      <p>
        With OMP installed and signed in, <a href={download}>download Trace Theater</a> to the
        project folder. Run this command there and open the local link it prints.
      </p>
      <code>node trace-theater.mjs --repo .</code>
      <p>
        Add <code>--omp --claude --codex</code> to include all three session sources.
      </p>
    </div>
  )
}

export function Managed({ fix }: { fix: Fixes }) {
  const { state, undo, error, pending, picked } = fix
  return (
    <section className="fx-manage tt-box">
      <div className="fx-line">
        <Bot size={23} />
        <strong>
          {!local
            ? 'Demo mode'
            : state?.project && state.available
              ? 'OMP ready · ' + state.project
              : 'Connect OMP'}
        </strong>
      </div>
      <p>
        {!local
          ? 'Try a simulated fix here. No model runs or files change. '
          : 'Choose a session below. '}
        OMP checks what happened and can add one instruction for the next run. Undo it here at any
        time.
      </p>
      {(!local || !state?.project || !state.available) && (
        <details open={local}>
          <summary>Use your own agent</summary>
          <Setup state={state} />
        </details>
      )}
      {state?.active.map((a) => (
        <div className="fx-managed" key={a.file + a.rule}>
          <div>
            <b>
              {local ? 'Active' : 'Simulated'} · {a.file}
            </b>
            <p>{rules[a.rule]}</p>
          </div>
          <button className="tt-btn" disabled={pending} onClick={() => undo(a)}>
            <Undo2 size={15} /> Undo
          </button>
        </div>
      ))}
      {!picked && error && <p role="alert">{error}</p>}
    </section>
  )
}
function CallEvidence({ s, f }: Picked) {
  const [calls, setCalls] = useState<Activity[]>([])
  useEffect(() => {
    let current = true
    if (['latency', 'repeats', 'failures'].includes(f.kind))
      loadSession(s.id)
        .then((record) => {
          if (current)
            setCalls(
              record.events.filter(
                (e) => e.type === 'tool' && (!f.subject || e.name === f.subject),
              ),
            )
        })
        .catch(() => {})
    return () => {
      current = false
    }
  }, [s.id, f])
  if (!calls.length) return null
  const ranked = calls
    .map((e, i) => ({ e, i }))
    .filter(
      ({ e }) =>
        calls.length <= 4 || f.kind === 'latency' || (f.kind === 'failures' ? e.error : e.repeat),
    )
  if (f.kind === 'latency') ranked.sort((a, b) => (b.e.ms ?? 0) - (a.e.ms ?? 0))
  const shown = ranked.slice(0, 4)
  const max = Math.max(1, ...shown.map(({ e }) => e.ms ?? 0))
  return (
    <div className="fx-proof">
      <b>{f.subject || 'All tools'}</b> ·{' '}
      {calls.length > 4
        ? 'Showing ' + shown.length + ' of ' + calls.length + ' calls'
        : 'Calls in this session'}
      {shown.map(({ e, i }) => (
        <div key={i} className="fx-call">
          <span>#{i + 1}</span>
          <i>
            <i style={{ width: (100 * (e.ms ?? 0)) / max + '%' }} />
          </i>
          <span>
            {e.ms === undefined
              ? '—'
              : (e.estimated ? '~' : '') +
                (e.ms >= 1000 ? +(e.ms / 1000).toFixed(1) + 's' : Math.round(e.ms) + 'ms')}
          </span>
          <strong>{e.error ? 'Failed' : e.repeat ? 'Repeated' : 'Recorded'}</strong>
        </div>
      ))}
    </div>
  )
}
export function FixDialog({ fix, watch }: { fix: Fixes; watch: Review }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  const { state, picked, pending, error, close, run, result, undone, undo } = fix
  const { s, f } = picked!
  const file = target(s)
  const options = choices(f.kind, f.subject)
  const active = state?.active.find((a) => a.file === file && options.includes(a.rule))
  const info = headline(f, s)
  const skip = result?.rule === 'skip'
  const canUse = !local || (state?.available && state.project && !s.id.startsWith('traces-'))
  return (
    <dialog
      className="fx-dialog"
      ref={ref}
      aria-labelledby="fx-heading"
      onCancel={(e) => {
        e.preventDefault()
        if (!pending) close()
      }}
    >
      <div className="fx-head">
        <div className="fx-line">
          <Bot size={22} />
          {local ? 'OMP agent' : 'Simulated agent'}
        </div>
        <button aria-label="Close fix" disabled={pending} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className="fx-content">
        <div className="fx-meta">
          {s.repo} / {s.harness} / {new Date(s.started).toLocaleString()}
        </div>
        <h2 id="fx-heading">
          {active
            ? local
              ? 'Instruction active'
              : 'Simulated fix applied'
            : skip
              ? 'No instruction added'
              : undone
                ? 'Fix undone'
                : info.title}
        </h2>
        <p>{result?.reason ?? info.why}</p>
        {!active && <CallEvidence s={s} f={f} />}
        {active ? (
          <>
            <div className="fx-rule">
              <b>
                <Check size={16} /> {file}
              </b>
              {rules[active.rule]}
            </div>
            <p>
              {local
                ? 'Start a fresh session and repeat the same task. Your agent will read the project instructions.'
                : s.id === 'demo-cart-before'
                  ? 'We included a second example run with the same task and one test call.'
                  : 'This example changed no files. On your machine, the next session reads the new instruction.'}{' '}
              Compare the results and check that the task still passes.
            </p>
          </>
        ) : !canUse ? (
          local && s.id.startsWith('traces-') ? (
            <p>Imported traces have no connected project. Choose a local coding session.</p>
          ) : (
            <Setup state={state} />
          )
        ) : (
          !skip && (
            <>
              <div className="fx-rule">
                <b>
                  Project instruction · {local ? state?.project : s.repo}/{file}
                </b>
                <p>
                  {options.length > 1
                    ? 'OMP can choose one instruction or skip the change.'
                    : 'OMP will add this only if the evidence supports it.'}
                </p>
                {options.map((k) => (
                  <div key={k}>{rules[k]}</div>
                ))}
              </div>
              <div className="fx-privacy">
                <ShieldCheck size={20} />
                <span>
                  {local
                    ? 'OMP sends counts, timing, error flags and tool categories to your configured model. Usage may cost money. Chat, arguments and file contents are excluded. Only a listed instruction can be added.'
                    : 'Demo only. No files will change and no model will run.'}
                </span>
              </div>
            </>
          )
        )}
        {error && <p role="alert">{error}</p>}
        <div className="fx-buttons">
          {active ? (
            <>
              <button className="tt-btn" disabled={pending} onClick={() => undo(active)}>
                <Undo2 size={16} />
                Undo
              </button>
              <button
                className="fx-primary"
                disabled={pending}
                onClick={() => {
                  close()
                  watch(s, f)
                }}
              >
                Compare runs <ArrowRight size={16} />
              </button>
            </>
          ) : (
            <>
              <button className="tt-btn" disabled={pending} onClick={close}>
                Close
              </button>
              {canUse && !skip && (
                <button className="fx-primary" disabled={pending} onClick={run}>
                  {pending ? (
                    <>
                      <LoaderCircle className="fx-wait" size={18} />
                      Analyzing…
                    </>
                  ) : local ? (
                    'Analyze & apply with OMP'
                  ) : (
                    'Simulate fix'
                  )}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
