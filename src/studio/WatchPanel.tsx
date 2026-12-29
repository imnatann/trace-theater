import './watch.css'
import { useState, useEffect, useMemo } from 'react'
import { ArrowRight, Check, Clock3, FolderOpen, RefreshCw, Search, Telescope } from 'lucide-react'
import type { Status } from '../local/pilot'
import type { Summary } from './data'
import { findings, type Finding } from './insights'

const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const duration = (t: number) => {
  const sec = Math.ceil(Math.max(0, t) / 1000)
  return sec >= 60
    ? Math.floor(sec / 60) + 'm ' + String(sec % 60).padStart(2, '0') + 's'
    : sec + 's'
}

export function Progress({ step }: { step: number }) {
  return (
    <ol className="ap-steps" aria-label="Autopilot progress">
      {['Find an edit', 'Write a fix', 'Replay & compare', 'Keep or discard'].map((label, i) => (
        <li
          key={label}
          aria-current={step === i ? 'step' : undefined}
          className={i < step ? 'done' : ''}
        >
          <span>{step > i ? <Check size={13} /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  )
}

type Watch = NonNullable<Status['watch']>
function reasons(counts: Watch['counts']) {
  return [
    counts.child &&
      counts.child + (counts.child === 1 ? ' subagent session' : ' subagent sessions'),
    counts.multiple && counts.multiple + ' with multiple prompts',
    counts.empty && counts.empty + ' without a prompt',
    counts.readOnly && counts.readOnly + ' without a recorded edit',
  ]
    .filter(Boolean)
    .join(' · ')
}
export type Actions = { inspect: (id: string, f?: Finding) => void; refresh: () => void }
export function WatchPanel({
  status,
  watch: w,
  project,
  all,
  refresh,
  inspect,
  now,
}: { status: Status; watch: Watch; project: string; all: Summary[]; now: number } & Actions) {
  const [request, setRequest] = useState<number>()
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    if (!request) return
    if (w.updated > request && !w.scanning) {
      setRequest(undefined)
      setDelayed(false)
      return
    }
    const timer = setTimeout(() => {
      setRequest(undefined)
      setDelayed(true)
    }, 12000)
    return () => clearTimeout(timer)
  }, [w.updated, w.scanning, request])
  const problem = useMemo(() => {
    const candidates = all.filter((s) => s.id.startsWith('omp-') && (s.errors || s.repeats))
    const target = candidates.sort((a, b) => b.errors - a.errors || b.repeats - a.repeats)[0]
    if (!target) return
    const f = findings([target]).find(
      (item) => item.kind === (target.errors ? 'failures' : 'repeats'),
    )
    return { target, f }
  }, [all])
  const scanning = !!request || w.scanning
  const pending = w.settlingUntil && !w.ready
  const matched = !!(pending || w.ready)
  const expired = now >= status.until
  const why = reasons(w.fresh)
  return (
    <>
      <div className="ap-watchhead">
        <span>
          <FolderOpen size={16} />
          {project}
        </span>
        <span>
          <Clock3 size={15} /> {duration(status.until - now)} left · {status.remaining}{' '}
          {status.remaining === 1 ? 'edit' : 'edits'} remaining
        </span>
      </div>
      <Progress step={0} />
      <div className="ap-monitor">
        <div className="ap-wait">
          <h3>
            {expired
              ? 'Finishing the watch'
              : matched
                ? 'New OMP edit detected'
                : 'Waiting for a new OMP edit'}
          </h3>
          {matched ? (
            <p>
              {pending && w.settlingUntil > now
                ? 'Allowing ' +
                  duration(w.settlingUntil - now) +
                  ' of quiet time to make sure the task has finished.'
                : 'The next check will verify the saved files before OMP runs.'}
            </p>
          ) : (
            <>
              <p>
                Open a <b>new OMP session</b> in <b>{project}</b>. Ask it to edit an existing file
                in one prompt. Let it finish, then leave the file as it is.
              </p>
              <p className="ap-example">
                For example, ask OMP to fix a typo in an existing README. Autopilot waits for one
                minute of inactivity before checking the saved edit.
              </p>
            </>
          )}
          <div className="ap-pulse" role="status">
            <span />
            {scanning
              ? 'Checking for sessions…'
              : w.updated
                ? 'Last scan ' + clock(w.updated) + ' · Every minute'
                : 'Waiting for first scan'}
            <button
              className="tt-link"
              disabled={scanning}
              onClick={() => {
                setDelayed(false)
                setRequest(Date.now())
                refresh()
              }}
            >
              <RefreshCw size={14} />
              Check now
            </button>
          </div>
          {delayed && (
            <p role="alert">Still waiting for the index. Check that the local server is running.</p>
          )}
        </div>
        <div className="ap-audit">
          <h4>
            <Search size={16} />
            Session check
          </h4>
          <div className="ap-numbers">
            <span>
              <b>{w.total}</b>Indexed
            </span>
            <span>
              <b>{w.newCount}</b>New since {clock(w.since)}
            </span>
            <span>
              <b>{w.fresh.edits}</b>To verify
            </span>
          </div>
          <p>
            {w.newCount > 0
              ? why || 'New edits will be checked against their saved file history.'
              : w.total
                ? 'Only sessions started after you turned on this watch can trigger a replay.'
                : 'No OMP sessions found for this project yet.'}
          </p>
          {w.total > 0 && (
            <div className="ap-breakdown">
              All indexed sessions
              <br />
              {[reasons(w.counts), w.counts.edits && w.counts.edits + ' single-prompt edits']
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
      </div>
      {problem && (
        <div className="ap-review">
          <Telescope size={19} />
          <span>
            One saved session has{' '}
            <b>
              {problem.target.errors
                ? problem.target.errors +
                  ' failed tool ' +
                  (problem.target.errors === 1 ? 'call' : 'calls')
                : problem.target.repeats +
                  ' repeated ' +
                  (problem.target.repeats === 1 ? 'call' : 'calls')}
            </b>
            . You can inspect it while you wait.
          </span>
          <button className="tt-link" onClick={() => inspect(problem.target.id, problem.f)}>
            View session <ArrowRight size={15} />
          </button>
        </div>
      )}
      <p className="ap-foot">
        {matched
          ? 'No replay has started for this edit yet.'
          : 'No model is running for this watch.'}{' '}
        Keep the local server on. Monitoring ends at {clock(status.until)}.
      </p>
    </>
  )
}
export function useClock(active: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
export { duration }
