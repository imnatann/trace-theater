import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseClaude, parseCodex } from '../src/local/adapters.ts'

const iso = (ms: number) => new Date(ms).toISOString()
const line = (value: unknown) => JSON.stringify(value)
const LONG = 5000

test('parseClaude maps usage, dedups message ids, pairs tools and detects repeats', () => {
  const base = Date.parse('2026-01-02T03:04:05.000Z')
  const t = (offset: number) => iso(base + offset)
  const cwd = 'C:\\Users\\me\\projects\\demo-app'
  const assistant = (offset: number, id: string, callId: string, input: number, text: string) => ({
    type: 'assistant',
    sessionId: 'sess-1',
    cwd,
    timestamp: t(offset),
    message: {
      id,
      role: 'assistant',
      model: 'claude-sonnet-4-5',
      content: [
        { type: 'thinking', thinking: 'SECRET THOUGHT' },
        { type: 'text', text },
        { type: 'tool_use', id: callId, name: 'Read', input: { file_path: 'C:\\secret\\file.ts' } },
      ],
      usage: {
        input_tokens: input,
        cache_creation_input_tokens: 50,
        cache_read_input_tokens: 200,
        output_tokens: 20,
      },
    },
  })
  const lines = [
    line({
      type: 'user',
      sessionId: 'sess-1',
      cwd,
      timestamp: t(0),
      message: { role: 'user', content: 'Fix the build' },
    }),
    line(assistant(1000, 'msg_1', 'toolu_1', 100, 'Checking files.')),
    line(assistant(1100, 'msg_1', 'toolu_1', 100, 'Checking files.')),
    line({
      type: 'user',
      sessionId: 'sess-1',
      cwd,
      timestamp: t(2000),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok', is_error: false }],
      },
    }),
    line(assistant(3000, 'msg_2', 'toolu_2', 10, 'Rereading.')),
    line({
      type: 'user',
      sessionId: 'sess-1',
      cwd,
      timestamp: t(4000),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'boom', is_error: true }],
      },
    }),
  ]

  const rec = parseClaude(lines)
  assert.ok(rec)
  assert.equal(rec.id, 'sess-1')
  assert.equal(rec.repo, 'demo-app')
  assert.equal(rec.harness, 'Claude Code')
  assert.equal(rec.started, base)
  assert.equal(rec.skipped, 0)
  assert.deepEqual(
    rec.events.map((e) => [e.type, e.name, e.start - base]),
    [
      ['user', 'User', 0],
      ['model', 'claude-sonnet-4-5', 1000],
      ['tool', 'Read', 1000],
      ['model', 'claude-sonnet-4-5', 3000],
      ['tool', 'Read', 3000],
    ],
  )

  const [user, model1, tool1, model2, tool2] = rec.events
  assert.equal(user.text, undefined)
  assert.equal(model1.model, 'claude-sonnet-4-5')
  assert.equal(model1.input, 100)
  assert.equal(model1.output, 20)
  assert.equal(model1.cacheRead, 200)
  assert.equal(model1.cacheWrite, 50)
  assert.equal(model1.tokens, 370)
  assert.equal(model1.ms, undefined)
  assert.equal(model1.estimated, undefined)
  assert.equal(model1.text, undefined)
  assert.equal(model2.tokens, 280)
  assert.equal(tool1.ms, 1000)
  assert.equal(tool1.estimated, true)
  assert.equal(tool1.error, undefined)
  assert.equal(tool1.repeat, undefined)
  assert.equal(tool2.ms, 1000)
  assert.equal(tool2.estimated, true)
  assert.equal(tool2.error, true)
  assert.equal(tool2.repeat, true)

  const raw = JSON.stringify(rec)
  assert.ok(!raw.includes('SECRET THOUGHT'))
  assert.ok(!raw.includes('file.ts'))
  assert.ok(!raw.includes('C:\\secret'))

  const withText = parseClaude(lines, true)
  assert.ok(withText)
  const visible = withText.events.map((e) => e.text)
  assert.deepEqual(visible, [
    'Fix the build',
    'Checking files.',
    undefined,
    'Rereading.',
    undefined,
  ])
  const textUser = parseClaude(
    [
      line({
        type: 'user',
        cwd,
        timestamp: t(0),
        message: { role: 'user', content: 'Fix the build' },
      }),
    ],
    true,
  )
  assert.ok(textUser)
  assert.equal(textUser.events[0].text, 'Fix the build')
})

test('parseClaude bounds opt-in text and never emits thinking', () => {
  const rec = parseClaude(
    [
      line({
        type: 'user',
        timestamp: iso(10_000),
        message: { role: 'user', content: 'x'.repeat(LONG) },
      }),
    ],
    true,
  )
  assert.ok(rec)
  const text = rec.events[0].text ?? ''
  assert.equal(text.length, 2000)
  assert.ok(text.endsWith('…'))
  assert.ok(!JSON.stringify(rec).includes('SECRET THOUGHT'))
})

test('parseClaude counts bad lines and returns null when there are no events', () => {
  const rec = parseClaude([
    'not json',
    '42',
    line({ type: 'system', content: 'ignored' }),
    line({
      type: 'user',
      timestamp: iso(5_000),
      message: { role: 'user', content: 'hello' },
    }),
  ])
  assert.ok(rec)
  assert.equal(rec.skipped, 2)
  assert.equal(rec.events.length, 1)
  assert.equal(parseClaude([]), null)
  assert.equal(parseClaude([line({ type: 'summary', summary: 'none' })]), null)
})

test('parseCodex maps last_token_usage, pairs tools and dedups repeated totals', () => {
  const base = Date.parse('2026-03-04T05:06:07.000Z')
  const t = (offset: number) => iso(base + offset)
  const total = (input: number, cached: number, output: number) => ({
    input_tokens: input,
    cached_input_tokens: cached,
    output_tokens: output,
    reasoning_output_tokens: 0,
    total_tokens: input + output,
  })
  const tokenCount = (offset: number, input: number, cached: number, output: number) =>
    line({
      timestamp: t(offset),
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: total(input, cached, output),
          last_token_usage: total(input, cached, output),
        },
      },
    })
  const call = (offset: number, callId: string) =>
    line({
      timestamp: t(offset),
      type: 'response_item',
      payload: {
        type: 'function_call',
        name: 'shell',
        arguments: '{"command":["bash","-lc","ls"]}',
        call_id: callId,
      },
    })
  const lines = [
    line({
      timestamp: t(0),
      type: 'session_meta',
      payload: { id: 'codex-1', cwd: '/home/me/repos/demo-codex' },
    }),
    line({ timestamp: t(1), type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
    line({
      timestamp: t(2),
      type: 'event_msg',
      payload: { type: 'user_message', message: 'Run tests' },
    }),
    call(3, 'call_1'),
    call(4, 'call_1'),
    line({
      timestamp: t(6),
      type: 'response_item',
      payload: { type: 'function_call_output', call_id: 'call_1', output: 'file.txt' },
    }),
    line({
      timestamp: t(7),
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'Listed files.' },
    }),
    tokenCount(8, 100, 40, 20),
    line({
      timestamp: t(9),
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: total(100, 40, 20),
          last_token_usage: total(100, 40, 20),
        },
      },
    }),
    call(10, 'call_2'),
    line({
      timestamp: t(12),
      type: 'response_item',
      payload: { type: 'function_call_output', call_id: 'call_2', output: 'failed', error: true },
    }),
    line({
      timestamp: t(13),
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'Done.' },
    }),
    tokenCount(14, 200, 50, 30),
  ]

  const rec = parseCodex(lines)
  assert.ok(rec)
  assert.equal(rec.id, 'codex-1')
  assert.equal(rec.repo, 'demo-codex')
  assert.equal(rec.harness, 'Codex CLI')
  assert.equal(rec.started, base + 2)
  assert.equal(rec.skipped, 0)
  assert.deepEqual(
    rec.events.map((e) => [e.type, e.name, e.start - base]),
    [
      ['user', 'User', 2],
      ['tool', 'shell', 3],
      ['model', 'gpt-5-codex', 8],
      ['tool', 'shell', 10],
      ['model', 'gpt-5-codex', 14],
    ],
  )

  const [user, tool1, model1, tool2, model2] = rec.events
  assert.equal(user.text, undefined)
  assert.equal(tool1.ms, 3)
  assert.equal(tool1.estimated, true)
  assert.equal(tool1.error, undefined)
  assert.equal(tool1.repeat, undefined)
  assert.equal(tool2.ms, 2)
  assert.equal(tool2.estimated, true)
  assert.equal(tool2.error, true)
  assert.equal(tool2.repeat, true)
  assert.equal(model1.input, 60)
  assert.equal(model1.cacheRead, 40)
  assert.equal(model1.output, 20)
  assert.equal(model1.tokens, 120)
  assert.equal(model1.ms, undefined)
  assert.equal(model1.text, undefined)
  assert.equal(model2.input, 150)
  assert.equal(model2.cacheRead, 50)
  assert.equal(model2.output, 30)
  assert.equal(model2.tokens, 230)
  const totalTokens = rec.events
    .filter((e) => e.type === 'model')
    .reduce((sum, e) => sum + (e.tokens ?? 0), 0)
  assert.equal(totalTokens, 350)
  const raw = JSON.stringify(rec)
  assert.ok(!raw.includes('Run tests'))
  assert.ok(!raw.includes('bash'))
  assert.ok(!raw.includes('file.txt'))

  const withText = parseCodex(lines, true)
  assert.ok(withText)
  assert.equal(withText.events[0].text, 'Run tests')
  assert.equal(withText.events[1].text, undefined)
  assert.equal(withText.events[2].text, 'Listed files.')
  assert.equal(withText.events[3].text, undefined)
  assert.equal(withText.events[4].text, 'Done.')
})

test('parseCodex keeps visible message bounds and handles missing usage', () => {
  const base = Date.parse('2026-04-01T00:00:00.000Z')
  const lines = [
    line({ type: 'session_meta', payload: { id: 'c2', cwd: 'C:\\work\\repo' } }),
    line({ type: 'turn_context', payload: { model: 'gpt-5' } }),
    line({
      timestamp: iso(base),
      type: 'event_msg',
      payload: { type: 'user_message', message: 'y'.repeat(LONG) },
    }),
    line({
      timestamp: iso(base + 1000),
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'hello ' + 'z'.repeat(LONG) },
    }),
  ]
  const rec = parseCodex(lines, true)
  assert.ok(rec)
  assert.equal(rec.repo, 'repo')
  assert.deepEqual(
    rec.events.map((e) => e.type),
    ['user', 'model'],
  )
  assert.equal(rec.events[0].text?.length, 2000)
  assert.ok(rec.events[0].text?.endsWith('…'))
  assert.equal(rec.events[1].text?.length, 2000)
  assert.ok(rec.events[1].text?.endsWith('…'))
  assert.equal(rec.events[1].tokens, undefined)
  assert.equal(rec.events[1].ms, undefined)
})

test('parseCodex counts bad lines and returns null without events', () => {
  assert.equal(parseCodex([]), null)
  assert.equal(
    parseCodex([line({ type: 'session_meta', payload: { id: 'x', cwd: '/tmp/demo' } })]),
    null,
  )
  const rec = parseCodex([
    'oops',
    line({
      timestamp: iso(5_000),
      type: 'event_msg',
      payload: { type: 'user_message', message: 'hi' },
    }),
  ])
  assert.ok(rec)
  assert.equal(rec.skipped, 1)
  assert.equal(rec.events.length, 1)
  assert.equal(rec.id, 'codex-5000')
})
