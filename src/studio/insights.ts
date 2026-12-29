import type { Summary } from './data.ts'

export interface Finding {
  kind: 'repeats' | 'failures' | 'latency' | 'overhead' | 'context'
  title: string
  evidence: string
  action: string
  subject?: string
  sessionId: string
  metric: string
}

interface ToolTotals {
  name: string
  calls: number
  errors: number
  ms: number
  measured: number
  repeats: number
  sessions: number
}

interface Insight {
  finding: Finding
  score: number
  baseline: string
  tool?: string
  purpose?: string
}

const KIND_ORDER: Finding['kind'][] = ['failures', 'repeats', 'latency', 'overhead', 'context']

function fmt(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function pct(part: number, total: number): string {
  if (total <= 0) return '0%'
  const value = (part / total) * 100
  return `${value > 0 && value < 1 ? value.toFixed(1) : Math.round(value)}%`
}

function fmtMs(ms: number): string {
  if (ms >= 3600000) return (ms / 3600000).toFixed(1) + ' h'
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(ms >= 10_000 ? 1 : 2)} s`
  return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`
}

function sessionCount(n: number): string {
  return `${fmt(n)} session${n === 1 ? '' : 's'}`
}

function bestSession(sessions: Summary[], score: (s: Summary) => number): Summary | undefined {
  let best: Summary | undefined
  let bestScore = -Infinity
  for (const s of sessions) {
    const value = score(s)
    if (
      best === undefined ||
      value > bestScore ||
      (value === bestScore && s.started > best.started)
    ) {
      best = s
      bestScore = value
    }
  }
  return best
}

function toolInSession(s: Summary, name: string) {
  const totals = { calls: 0, errors: 0, ms: 0, measured: 0, repeats: 0 }
  for (const t of s.tools) {
    if (t.name !== name) continue
    totals.calls += t.calls
    totals.errors += t.errors
    totals.ms += t.ms
    totals.measured += t.measured
    totals.repeats += t.repeats
  }
  return totals
}

function aggregateTools(sessions: Summary[]): ToolTotals[] {
  const map = new Map<string, ToolTotals>()
  for (const s of sessions) {
    const seen = new Set<string>()
    for (const t of s.tools) {
      let a = map.get(t.name)
      if (!a) {
        a = { name: t.name, calls: 0, errors: 0, ms: 0, measured: 0, repeats: 0, sessions: 0 }
        map.set(t.name, a)
      }
      a.calls += t.calls
      a.errors += t.errors
      a.ms += t.ms
      a.measured += t.measured
      a.repeats += t.repeats
      if (!seen.has(t.name)) {
        a.sessions++
        seen.add(t.name)
      }
    }
  }
  return [...map.values()]
}

function topBy(tools: ToolTotals[], value: (t: ToolTotals) => number): ToolTotals | undefined {
  return tools
    .filter((t) => value(t) > 0)
    .sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name))[0]
}

export function uncachedBackground(s: Summary): number {
  let buckets = 0
  for (const o of s.overhead) buckets += o.tokens
  return Math.max(
    0,
    Math.max(buckets, s.backgroundTokens) - s.overhead.reduce((n, o) => n + o.cache, 0),
  )
}

function analyze(sessions: Summary[]): Insight[] {
  const insights: Insight[] = []
  const tools = aggregateTools(sessions)
  const summaryCalls = sessions.reduce((n, s) => n + s.calls, 0)
  const summaryErrors = sessions.reduce((n, s) => n + s.errors, 0)
  const summaryRepeats = sessions.reduce((n, s) => n + s.repeats, 0)

  const repeatTool = topBy(tools, (t) => t.repeats)
  if (repeatTool) {
    const focus = bestSession(sessions, (s) => toolInSession(s, repeatTool.name).repeats)
    if (focus) {
      const inFocus = toolInSession(focus, repeatTool.name)
      insights.push({
        finding: {
          kind: 'repeats',
          title: `Repeated ${repeatTool.name} calls`,
          evidence: `${repeatTool.name} repeated identical arguments ${fmt(repeatTool.repeats)} times across ${fmt(repeatTool.calls)} calls (${pct(repeatTool.repeats, repeatTool.calls)}) in ${sessionCount(repeatTool.sessions)}. Repeats can be legitimate.`,
          action:
            repeatTool.name.toLowerCase() === 'wait'
              ? 'Check which jobs are being polled. Try waiting for completion notifications and compare wait calls and elapsed time on the same task.'
              : `Check what changed between ${repeatTool.name} calls. Reuse a prior result only for a read with unchanged inputs and unchanged data.`,
          sessionId: focus.id,
          metric: `${repeatTool.name} repeat calls`,
        },
        score: repeatTool.repeats,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(inFocus.repeats)} repeats across ${fmt(inFocus.calls)} calls; all sessions: ${fmt(repeatTool.repeats)} repeats across ${fmt(repeatTool.calls)} calls.`,
        tool: repeatTool.name,
      })
    }
  } else if (summaryRepeats > 0) {
    const focus = bestSession(sessions, (s) => s.repeats)
    if (focus) {
      insights.push({
        finding: {
          kind: 'repeats',
          title: 'Repeated tool calls',
          evidence: `Tool calls repeated identical arguments ${fmt(summaryRepeats)} times across ${fmt(summaryCalls)} calls. Repeats can be legitimate.`,
          action:
            'Check whether inputs changed. Try reusing only read-only results with unchanged inputs for identical tool arguments and compare repeat calls on the same tasks.',
          sessionId: focus.id,
          metric: 'repeat calls',
        },
        score: summaryRepeats,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(focus.repeats)} repeats across ${fmt(focus.calls)} calls; all sessions: ${fmt(summaryRepeats)} repeats across ${fmt(summaryCalls)} calls.`,
      })
    }
  }

  const failureTool = topBy(tools, (t) => t.errors)
  if (failureTool) {
    const focus = bestSession(sessions, (s) => toolInSession(s, failureTool.name).errors)
    if (focus) {
      const inFocus = toolInSession(focus, failureTool.name)
      const rate =
        failureTool.calls > 0
          ? ` of ${fmt(failureTool.calls)} calls (${pct(failureTool.errors, failureTool.calls)})`
          : ' times'
      insights.push({
        finding: {
          kind: 'failures',
          title: `${failureTool.name} failures`,
          evidence: `${failureTool.name} failed ${fmt(failureTool.errors)}${rate} in ${sessionCount(failureTool.sessions)}.`,
          action: `Validate arguments before running ${failureTool.name} calls and compare ${failureTool.name} error rate on the same tasks.`,
          sessionId: focus.id,
          metric: `${failureTool.name} error rate`,
        },
        score: failureTool.errors * 10,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(inFocus.errors)} of ${fmt(inFocus.calls)} calls failed; all sessions: ${fmt(failureTool.errors)} of ${fmt(failureTool.calls)} calls failed.`,
        tool: failureTool.name,
      })
    }
  } else if (summaryErrors > 0) {
    const focus = bestSession(sessions, (s) => s.errors)
    if (focus) {
      insights.push({
        finding: {
          kind: 'failures',
          title: 'Tool failures',
          evidence: `${fmt(summaryErrors)} tool calls failed across ${fmt(summaryCalls)} calls in ${sessionCount(sessions.length)}.`,
          action:
            'Validate arguments before running tool calls and compare tool error rate on the same tasks.',
          sessionId: focus.id,
          metric: 'tool error rate',
        },
        score: summaryErrors * 10,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(focus.errors)} of ${fmt(focus.calls)} calls failed; all sessions: ${fmt(summaryErrors)} of ${fmt(summaryCalls)} calls failed.`,
      })
    }
  }

  const slowTool = topBy(tools, (t) => t.ms)
  if (slowTool) {
    const focus = bestSession(sessions, (s) => toolInSession(s, slowTool.name).ms)
    if (focus) {
      const inFocus = toolInSession(focus, slowTool.name)
      const timing =
        slowTool.ms > slowTool.measured
          ? ' including ' + fmtMs(slowTool.ms - slowTool.measured) + ' estimated'
          : ''
      insights.push({
        finding: {
          kind: 'latency',
          title: `Most time in ${slowTool.name}`,
          evidence: `${fmtMs(slowTool.ms)} across ${fmt(slowTool.calls)} calls${timing}.`,
          action: `Inspect long ${slowTool.name} calls. Try fewer polling steps or smaller requests, then compare active time on the same task.`,
          sessionId: focus.id,
          metric: `cumulative ${slowTool.name} time`,
        },
        score: slowTool.ms / 1_000,
        baseline: `Most affected session \`${focus.id}\`: ${fmtMs(inFocus.ms)} across ${fmt(inFocus.calls)} calls; all sessions: ${fmtMs(slowTool.ms)} across ${fmt(slowTool.calls)} calls.`,
        tool: slowTool.name,
      })
    }
  }

  const purposes = new Map<string, { name: string; tokens: number }>()
  let totalBackground = 0
  for (const s of sessions) {
    totalBackground += uncachedBackground(s)
    for (const o of s.overhead) {
      let p = purposes.get(o.name)
      if (!p) {
        p = { name: o.name, tokens: 0 }
        purposes.set(o.name, p)
      }
      p.tokens += Math.max(0, o.tokens - o.cache)
    }
  }
  const purpose = [...purposes.values()]
    .filter((p) => p.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))[0]
  if (purpose && totalBackground > 0) {
    const focus = bestSession(sessions, (s) =>
      s.overhead.reduce(
        (n, o) => n + (o.name === purpose.name ? Math.max(0, o.tokens - o.cache) : 0),
        0,
      ),
    )
    if (focus) {
      const inFocus = focus.overhead.reduce(
        (n, o) => n + (o.name === purpose.name ? Math.max(0, o.tokens - o.cache) : 0),
        0,
      )
      const scope =
        sessions.length === 1 ? 'in this session' : `across ${fmt(sessions.length)} sessions`
      insights.push({
        finding: {
          kind: 'overhead',
          title: `Background tokens for ${purpose.name}`,
          evidence: `${purpose.name} accounted for ${fmt(purpose.tokens)} of ${fmt(totalBackground)} uncached background tokens (${pct(purpose.tokens, totalBackground)}) ${scope}.`,
          action: `Test fewer ${purpose.name} calls on the same task. Compare background usage and check whether the agent still completes the task correctly.`,
          sessionId: focus.id,
          metric: `${purpose.name} uncached background token share`,
        },
        score: purpose.tokens / 1_000,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(inFocus)} of ${fmt(uncachedBackground(focus))} uncached background tokens; all sessions: ${fmt(purpose.tokens)} of ${fmt(totalBackground)} uncached background tokens.`,
        purpose: purpose.name,
      })
    }
  }

  const ordered = [...sessions].sort((a, b) => a.started - b.started)
  if (ordered.length >= 2) {
    const earliest = ordered[0]
    const latest = ordered[ordered.length - 1]
    const growth = latest.input - earliest.input
    if (growth > 0) {
      const focus = bestSession(ordered, (s) => s.input) ?? latest
      const gain = earliest.input > 0 ? ` (+${pct(growth, earliest.input)})` : ''
      insights.push({
        finding: {
          kind: 'context',
          title: 'Fresh input difference',
          evidence: `Fresh input changed from ${fmt(earliest.input)} to ${fmt(latest.input)} tokens across ${sessionCount(ordered.length)}${gain}.`,
          action:
            'Compare identical tasks with a shorter startup context. Different task sizes can explain this gap.',
          sessionId: focus.id,
          metric: 'fresh input tokens per session',
        },
        score: growth / 1_000,
        baseline: `Most affected session \`${focus.id}\`: ${fmt(focus.input)} fresh input tokens; chronological span: ${fmt(earliest.input)} → ${fmt(latest.input)} tokens across ${fmt(ordered.length)} sessions.`,
      })
    }
  }

  return insights.sort(
    (a, b) =>
      b.score - a.score || KIND_ORDER.indexOf(a.finding.kind) - KIND_ORDER.indexOf(b.finding.kind),
  )
}

export function findings(sessions: Summary[]): Finding[] {
  return analyze(sessions).map((i) => ({ ...i.finding, subject: i.tool ?? i.purpose }))
}

export function experiment(sessions: Summary[], focus: Finding): string {
  const insight = analyze(sessions).find((i) => i.finding.kind === focus.kind)
  const baseline = insight
    ? [`- ${focus.evidence}`, `- ${insight.baseline}`]
    : [`- ${focus.evidence}`]
  return [
    `# Experiment: ${focus.title}`,
    '',
    `**Harness change:** ${focus.action}`,
    '',
    '**Baseline**',
    ...baseline,
    '',
    '**Measure after**',
    `Run the same tasks with and without this change and compare **${focus.metric}** against the baseline. Check the output for correctness and repeat before drawing conclusions.`,
  ].join('\n')
}
