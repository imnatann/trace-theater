import type { Library } from './library.ts'
import { replayTask } from './replay.ts'
import { evolve, type Report } from './evolve.ts'
import { readSlot, writeSlot } from './slot.ts'
import { watchSummary, watchWindow } from '../studio/monitor.ts'
import { FixError } from './fixes.ts'

export interface Status {
  remaining: number
  running: boolean
  until: number
  active: string | null
  history: Report[]
  warning: string
  watch?: ReturnType<typeof watchSummary> & { since: number; updated: number; scanning: boolean }
  startedAt?: number
}
export function pilot(lib: Library, execute = evolve) {
  let remaining = 0,
    since = 0,
    until = 0
  let controller: AbortController | undefined
  let warning = ''
  const history: Report[] = []
  const seen = new Set<string>()
  let changing = false,
    startedAt = 0
  async function status(): Promise<Status> {
    let active = null,
      problem = ''
    if (lib.repo)
      try {
        active = (await readSlot(lib.repo)).rule
      } catch {
        problem = 'Cannot verify the managed instruction. Check AGENTS.md.'
      }
    const watch = remaining
      ? {
          ...watchSummary(lib.state.sessions, since, Date.now(), seen),
          since,
          updated: lib.state.updated,
          scanning: lib.state.scanning,
        }
      : undefined
    return {
      watch,
      startedAt,
      remaining,
      running: !!controller,
      until,
      history,
      active,
      warning: problem || warning,
    }
  }
  function stop() {
    remaining = 0
    until = 0
    controller?.abort()
  }
  function begin(id: string) {
    const ac = new AbortController()
    controller = ac
    startedAt = Date.now()
    remaining = Math.max(0, remaining - 1)
    seen.add(id)
    const row: Report = {
      id,
      phase: 'checking',
      reason: 'Checking the recorded task and files.',
      before: [],
      after: [],
    }
    history.unshift(row)
    if (history.length > 10) history.pop()
    const load = () => replayTask(lib, id)
    void execute(lib.repo!, load, ac.signal, (r) => Object.assign(row, r))
      .catch((err) => {
        row.phase = ac.signal.aborted ? 'stopped' : row.rule ? 'reverted' : 'skipped'
        row.reason = ac.signal.aborted
          ? 'Stopped before applying the instruction.'
          : err instanceof FixError
            ? err.message
            : 'Could not verify the run. No instruction was applied.'
      })
      .finally(() => {
        controller = undefined
      })
  }
  function tick() {
    if (remaining && Date.now() >= until) {
      remaining = 0
      warning = 'Monitoring ended after one hour.'
    }
    if (!remaining || controller || changing || lib.state.scanning) return
    const { ready } = watchSummary(lib.state.sessions, since, Date.now(), seen)
    if (ready) begin(ready)
  }
  async function change(body: Record<string, unknown>, watchStart = Date.now()) {
    if (body.action === 'stop') {
      stop()
      return status()
    }
    if (!lib.repo) throw new FixError('Start in a trusted project with --repo .')
    if (controller || changing || remaining) throw new FixError('Stop the current loop first.')
    changing = true
    try {
      const slot = await readSlot(lib.repo)
      warning = ''
      if (body.action === 'undo') {
        if (!slot.rule || slot.rule !== body.rule)
          throw new FixError('The active rule changed. Refresh and retry.')
        await writeSlot(lib.repo, slot, null)
      } else if (body.action === 'watch') {
        if (body.limit !== 1 && body.limit !== 3)
          throw new FixError('Choose one or three sessions.')
        since = watchStart
        until = since + watchWindow
        remaining = body.limit
      } else if (
        body.action === 'run' &&
        typeof body.id === 'string' &&
        lib.state.sessions.some((s) => s.id === body.id && s.id.startsWith('omp-'))
      ) {
        begin(body.id)
      } else throw new FixError('Choose an indexed OMP session.')
      return status()
    } finally {
      changing = false
    }
  }
  return { tick, status, change, stop, busy: () => !!controller || !!remaining || changing }
}
