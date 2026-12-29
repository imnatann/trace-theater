import type { Activity, Recording } from './data.ts'

// A deterministic workload with bursts of parallel coding sessions. No sample reads from disk.
export function demos(until: number): Recording[] {
  const repos = ['atlas-web', 'papertrail', 'luma-api', 'atlas-web', 'relay-cli', 'design-kit']
  const tasks = [
    'Fix the keyboard focus in the search dialog.',
    'Trace the failing export test.',
    'Add pagination to the projects endpoint.',
    'Check the mobile navigation layout.',
    'Find why the status command runs twice.',
    'Improve contrast on the menu items.',
  ]
  const models = ['Claude Sonnet 4.5', 'GPT-5.2', 'Claude Opus 4.5', 'Gemini 3 Pro', 'GPT-5 mini']
  const result: Recording[] = []
  let seed = 31
  const next = (max: number) => {
    seed = (seed * 16807) % 2147483647
    return Math.floor((seed / 2147483647) * max)
  }
  const load = [
    3, 4, 2, 1, 3, 6, 4, 3, 2, 4, 3, 6, 3, 1, 3, 2, 2, 3, 6, 4, 2, 3, 5, 4, 2, 4, 8, 6, 3, 4,
  ]
  load.forEach((count, day) => {
    const midnight = new Date(until)
    midnight.setHours(0, 0, 0, 0)
    midnight.setDate(midnight.getDate() + day - 29)
    const available = Math.min(until - +midnight, 22 * 36e5)
    for (let i = 0; i < count; i++) {
      const parent = i === 1 && count >= 4 ? result.at(-1) : undefined
      const idx = parent ? repos.indexOf(parent.repo) : next(repos.length)
      const harness = parent?.harness ?? ['OMP', 'Claude Code', 'Codex CLI', 'OMP'][next(4)]
      const model =
        harness === 'Claude Code'
          ? models[next(3) === 2 ? 2 : 0]
          : harness === 'Codex CLI'
            ? models[next(4) === 3 ? 4 : 1]
            : models[[0, 0, 1, 2, 3, 4][next(6)]]
      const events: Activity[] = []
      const started = +midnight + Math.floor(available * (0.28 + (0.68 * i) / count))
      let t = started
      function add(e: Omit<Activity, 'start' | 'id'>) {
        events.push({ ...e, id: 'ev' + events.length, start: t })
        t += (e.ms || 0) + 110
      }
      add({ type: 'user', name: 'User', text: tasks[idx] })
      const rounds = 5 + next(6)
      for (let j = 0; j < rounds; j++) {
        const input = 950 + next(2600),
          output = 90 + next(580),
          cacheRead = 1400 + next(2600) + j * 620,
          cacheWrite = 480 + next(880)
        const last = j === rounds - 1
        add({
          type: 'model',
          name: model,
          model,
          input,
          output,
          cacheRead,
          cacheWrite,
          tokens: input + output + cacheRead + cacheWrite,
          ms: 1200 + next(8900),
          text:
            j === 0
              ? 'I’ll locate the relevant code and check the existing tests.'
              : last
                ? 'The targeted checks now pass. I left the rest of the project unchanged.'
                : undefined,
        })
        if (last) break
        const name = ['grep', 'read', 'read', 'edit', 'shell', 'read', 'edit', 'shell', 'shell'][j]
        const error = name === 'shell' && next(5) === 0
        add({
          type: 'tool',
          name,
          ms: name === 'shell' ? 4000 + next(41500) : 60 + next(1600),
          error,
          repeat: j === 2 && next(2) === 0,
        })
      }
      if (harness === 'OMP')
        add({
          type: 'background',
          model: models[4],
          name: 'job-caption',
          ms: 480 + next(920),
          tokens: 1540,
          input: 1500,
          output: 40,
        })
      result.push({
        id: 'demo-' + (110000 + day * 139 + i * 13),
        repo: repos[idx],
        parent: parent?.id,
        started,
        harness,
        events,
        skipped: 0,
      })
    }
  })
  // A matched pair for the interactive walkthrough. Both runs finish the same task.
  for (const before of [true, false]) {
    const started = until - (before ? 300000 : 120000)
    const events: Activity[] = []
    let start = started
    function add(item: Omit<Activity, 'start' | 'id'>) {
      events.push({ ...item, start, id: 'step-' + events.length })
      start += item.ms ?? 0
    }
    add({ type: 'user', name: 'User', text: 'Fix the cart rounding bug and run the tests.' })
    const tokens = before ? [1300, 1900, 2200, 2400, 2400, 1800] : [1300, 1900, 2300, 1900]
    const ms = before ? [1000, 1500, 1500, 1500, 1000, 1000] : [800, 1200, 800, 700]
    tokens.forEach((n, i) => {
      const last = i === tokens.length - 1
      add({
        type: 'model',
        name: 'GPT-5.2',
        model: 'GPT-5.2',
        input: n - 80,
        output: 80,
        tokens: n,
        ms: ms[i],
        costUsd: n * 0.000005,
        text: last ? 'The cart rounds correctly. All 12 tests passed.' : undefined,
      })
      if (!last)
        add({
          type: 'tool',
          name: ['read', 'edit'][i] ?? 'test_runner',
          ms: [1000, 1500][i] ?? 8000,
          repeat: i > 2,
        })
    })
    result.push({
      id: before ? 'demo-cart-before' : 'demo-cart-after',
      repo: 'orbit',
      harness: 'OMP',
      started,
      events,
      skipped: 0,
    })
  }
  return result
}
