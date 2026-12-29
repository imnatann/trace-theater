import type { Summary } from './data.ts'
import type { Finding } from './insights.ts'

export type Kind = Finding['kind']
export const rules = {
  reuse:
    'Before repeating a read-only lookup, reuse its result only if the inputs and underlying data are still known to be unchanged.',
  tests:
    'When safe, finish related edits before repeating the same test. Keep every required check and run the tests after the last relevant change.',
  retry:
    'After a tool error, inspect its cause and check the inputs and working directory before retrying. Avoid identical retries unless the failure is transient.',
  narrow:
    'Start searches with the most relevant files and expand the scope if needed. Keep required verification intact.',
  wait: 'For long jobs, prefer completion notifications over repeated status checks when available. Verify the final result.',
  context:
    'Start with the relevant file sections. Expand as needed instead of repeatedly loading entire files. Always follow required project instructions.',
  background:
    'Avoid duplicate optional background summaries for the same unchanged task. Keep required tracking and checks.',
} as const
export type Rule = keyof typeof rules
export type Target = 'AGENTS.md' | 'CLAUDE.md'
export type Applied = { file: Target; rule: Rule }
export interface Connection {
  project?: string
  active: Applied[]
  available: boolean
}
export interface Decision {
  rule: Rule | 'skip'
  reason: string
}

export function choices(kind: Kind, name = ''): Rule[] {
  const read = /^(read|grep|search|find|list|ls|glob|read_file|file_search)$/i.test(name)
  const test = /^(test|tests|test_runner|run_tests|pytest)$/i.test(name)
  const wait = /^(wait|poll|sleep|status|wait_agent)$/i.test(name)
  switch (kind) {
    case 'failures':
      return ['retry']
    case 'overhead':
      return ['background']
    case 'context':
      return ['context']
    case 'repeats':
      return wait ? ['wait'] : test ? ['tests'] : read ? ['reuse'] : ['reuse', 'tests', 'wait']
    case 'latency':
      return wait ? ['wait'] : test ? ['tests'] : read ? ['narrow'] : ['narrow', 'wait', 'tests']
  }
}
export function target(s: Summary): Target {
  return s.harness === 'Claude Code' ? 'CLAUDE.md' : 'AGENTS.md'
}
export function headline(f: Finding, s: Summary) {
  const tool = s.tools.find((t) => t.name === f.subject)
  const calls = tool?.calls ?? s.calls
  const repeated = tool?.repeats ?? s.repeats
  const errors = tool?.errors ?? s.errors
  const name = f.subject || 'tool'
  const number = (n: number) => n.toLocaleString('en-US')
  switch (f.kind) {
    case 'repeats': {
      if (choices('repeats', name)[0] === 'wait')
        return {
          title: 'Your agent checked the same job again',
          why:
            number(repeated) +
            ' of ' +
            number(calls) +
            ' waits used the same inputs. The job may still have been running. A completion alert could replace some checks if the tool supports it.',
        }
      if (s.id === 'demo-cart-before' && name === 'test_runner')
        return {
          title: 'Your agent repeated 2 test runs',
          why: 'The same test ran three times in a row, taking 8 seconds each time. No file edits were recorded between runs.',
        }
      const what =
        name === 'test_runner' ? 'test run' : name === 'read' ? 'file read' : name + ' call'
      return {
        title:
          'Your agent repeated ' +
          (repeated === 1 ? 'a ' + what : number(repeated) + ' ' + what + 's'),
        why:
          number(repeated) +
          ' of ' +
          number(calls) +
          ' calls used the same inputs as an earlier call. Repeating a check can make sense after an edit.',
      }
    }
    case 'failures':
      return {
        title: `${number(errors)} of ${number(calls)} ${name} calls failed`,
        why: 'Your agent may be spending time retrying a command that needs different inputs.',
      }
    case 'latency': {
      const ms = tool?.ms ?? 0
      const seconds =
        ms >= 60000
          ? (ms / 60000).toFixed(1) + ' min'
          : ms >= 1000
            ? +(ms / 1000).toFixed(1) + 's'
            : Math.round(ms) + 'ms'
      return {
        title: `${name} took ${seconds} across ${number(calls)} ${calls === 1 ? 'call' : 'calls'}`,
        why:
          (tool && tool.measured < ms ? 'Some timings are estimates. ' : '') +
          'This is time spent inside the tool. Calls can overlap, so the time you could save may be smaller.',
      }
    }
    case 'overhead':
      return {
        title: `Background work used ${number(s.backgroundTokens)} tokens`,
        why: 'Your agent also processes tasks like naming a session. Tokens measure how much text the model handles.',
      }
    case 'context':
      return {
        title: `The model read ${number(s.input)} new input tokens`,
        why: 'The agent may be loading more text than it needs. Larger tasks can also explain a higher count.',
      }
  }
}
