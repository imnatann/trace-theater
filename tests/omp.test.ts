import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseOmp } from '../src/local/omp.ts'

const iso = (n: number) => new Date(n).toISOString()
const line = (v: unknown) => JSON.stringify(v)

test('returns null when there is no session header', () => {
  assert.equal(parseOmp([]), null)
  assert.equal(parseOmp(['', 'not json', line({ type: 'title', title: 'Hidden' })]), null)
  assert.equal(parseOmp(['{"type":"session"']), null)
})

test('parses session, chat, tool timing, repeats, background usage and dedupes', () => {
  const lines = [
    line({ type: 'title', title: 'Do not leak' }),
    line({
      type: 'session',
      id: 's1',
      timestamp: iso(1_000_000),
      cwd: 'C:\\work\\trace-theater',
      parentSession: '/home/u/sessions/parent-uuid.jsonl',
    }),
    line({
      type: 'message',
      id: 'u1',
      timestamp: iso(1_100_000),
      message: { role: 'user', timestamp: 1_050_000, content: 'hello sk-abcdefghijklmnop' },
    }),
    line({
      type: 'message',
      id: 'a1',
      timestamp: iso(1_300_000),
      message: {
        role: 'assistant',
        model: 'claude-x',
        timestamp: 1_050_100,
        completedAt: 1_200_000,
        duration: 149_900,
        stopReason: 'toolUse',
        usage: {
          input: 100,
          output: 50,
          cacheRead: 20,
          cacheWrite: 10,
          totalTokens: 200,
          reasoningTokens: 30,
          cost: { total: 0 },
        },
        content: [
          { type: 'thinking', thinking: 'secret thought' },
          { type: 'text', text: 'Running tool' },
          { type: 'toolCall', id: 'tc1', name: 'read', arguments: { path: 'a.ts', line: 1 } },
        ],
      },
    }),
    line({
      type: 'message',
      id: 'r1',
      timestamp: iso(1_350_000),
      message: {
        role: 'toolResult',
        toolCallId: 'tc1',
        toolName: 'read',
        timestamp: 1_350_000,
        details: { wallTimeMs: 140_000 },
        isError: false,
      },
    }),
    line({
      type: 'message',
      id: 'a2',
      timestamp: iso(1_600_000),
      message: {
        role: 'assistant',
        model: 'claude-x',
        timestamp: 1_400_000,
        completedAt: 1_500_000,
        usage: {
          input: 10,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 15,
          cost: { total: 0.002 },
        },
        content: [
          // Same name and canonical args as tc1 despite key order.
          { type: 'toolCall', id: 'tc2', name: 'read', arguments: { line: 1, path: 'a.ts' } },
          { type: 'toolCall', id: 'tc3', name: 'bash', arguments: '{"cmd":"ls"}' },
        ],
      },
    }),
    line({
      type: 'message',
      id: 'r2',
      timestamp: iso(1_750_000),
      message: {
        role: 'toolResult',
        toolCallId: 'tc2',
        toolName: 'read',
        timestamp: 1_750_000,
        isError: true,
      },
    }),
    line({
      type: 'model_usage',
      purpose: 'title',
      model: 'haiku',
      timestamp: iso(2_000_000),
      duration: 400_000,
      usage: { input: 5, output: 5, cacheRead: 100, reasoningTokens: 40, cost: { total: 0.001 } },
    }),
    // Duplicate message line must not duplicate events.
    line({
      type: 'message',
      id: 'a2',
      timestamp: iso(1_600_000),
      message: {
        role: 'assistant',
        model: 'claude-x',
        timestamp: 1_400_000,
        completedAt: 1_500_000,
        content: [
          { type: 'toolCall', id: 'tc2', name: 'read', arguments: { line: 1, path: 'a.ts' } },
        ],
      },
    }),
    '{"type":"message"',
  ]

  const rec = parseOmp(lines)
  assert.ok(rec)
  assert.equal(rec.id, 's1')
  assert.equal(rec.parent, 'parent-uuid')
  assert.equal(rec.repo, 'trace-theater')
  assert.equal(rec.harness, 'omp')
  assert.equal(rec.started, 1_000_000)
  assert.equal(rec.skipped, 1)
  assert.equal(rec.events.length, 7)
  assert.equal(new Set(rec.events.map((e) => e.id)).size, 7)

  const [user, model1, tool1, model2, tool2, tool3, bg] = rec.events
  assert.equal(user.type, 'user')
  assert.equal(user.start, 1_050_000)
  assert.equal(user.text, undefined)

  assert.equal(model1.id, 'a1')
  assert.equal(model1.type, 'model')
  assert.equal(model1.name, 'claude-x')
  assert.equal(model1.model, 'claude-x')
  assert.equal(model1.start, 1_050_100)
  assert.equal(model1.ms, 149_900)
  assert.equal(model1.input, 100)
  assert.equal(model1.output, 50)
  assert.equal(model1.cacheRead, 20)
  assert.equal(model1.cacheWrite, 10)
  assert.equal(model1.tokens, 200) // reasoning not double counted
  assert.equal(model1.costUsd, undefined) // zero placeholder ignored
  assert.equal(model1.text, undefined)

  assert.equal(tool1.id, 'tc1')
  assert.equal(tool1.type, 'tool')
  assert.equal(tool1.name, 'read')
  assert.equal(tool1.start, 1_200_000) // completion of requesting assistant call
  assert.equal(tool1.ms, 140_000) // recorded wallTimeMs wins
  assert.equal(tool1.estimated, undefined)
  assert.equal(tool1.repeat, undefined)
  assert.equal(tool1.error, undefined)

  assert.equal(model2.id, 'a2')
  assert.equal(model2.start, 1_400_000)
  assert.equal(model2.ms, 100_000)
  assert.equal(model2.costUsd, 0.002)

  assert.equal(tool2.id, 'tc2')
  assert.equal(tool2.start, 1_500_000)
  assert.equal(tool2.ms, 250_000) // inferred from result end minus completion
  assert.equal(tool2.estimated, true)
  assert.equal(tool2.error, true)
  assert.equal(tool2.repeat, true)

  assert.equal(tool3.id, 'tc3')
  assert.equal(tool3.name, 'bash')
  assert.equal(tool3.start, 1_500_000)
  assert.equal(tool3.ms, undefined) // pending call stays untimed
  assert.equal(tool3.estimated, undefined)
  assert.equal(tool3.repeat, undefined)

  assert.equal(bg.type, 'background')
  assert.equal(bg.name, 'title')
  assert.equal(bg.model, 'haiku')
  assert.equal(bg.start, 1_600_000)
  assert.equal(bg.ms, 400_000)
  assert.equal(bg.tokens, 110) // input+output+cacheRead, reasoning excluded
  assert.equal(bg.costUsd, 0.001)

  const serialized = JSON.stringify(rec)
  assert.ok(!serialized.includes('Do not leak'))
  assert.ok(!serialized.includes('secret thought'))
  assert.ok(!serialized.includes('Running tool'))
  assert.ok(!serialized.includes('abcdefghijklmnop'))
  assert.ok(!serialized.includes('trace-theater/C')) // no full paths
  assert.ok(!serialized.includes('a.ts')) // tool args discarded
})

test('includeText emits only visible chat text, masked and truncated', () => {
  const lines = [
    line({ type: 'session', id: 's2', timestamp: iso(5_000), cwd: '/repo/app/' }),
    line({
      type: 'message',
      id: 'u1',
      timestamp: iso(6_000),
      message: {
        role: 'user',
        timestamp: 5_500,
        content: 'token: hunter2 and Bearer abcdefgh12345678',
      },
    }),
    line({
      type: 'message',
      id: 'a1',
      timestamp: iso(8_000),
      message: {
        role: 'assistant',
        model: 'm1',
        timestamp: 6_000,
        duration: 500,
        content: [
          { type: 'thinking', thinking: 'internal plan' },
          { type: 'text', text: 'visible line' },
          { type: 'text', text: 'x'.repeat(2500) },
          { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'secret.txt' } },
        ],
      },
    }),
  ]

  const off = parseOmp(lines)
  assert.ok(off)
  assert.ok(off.events.every((e) => e.text === undefined))

  const rec = parseOmp(lines, true)
  assert.ok(rec)
  const user = rec.events.find((e) => e.id === 'u1')
  assert.ok(user)
  assert.equal(user.text, 'token:[redacted] and Bearer [redacted]')

  const model = rec.events.find((e) => e.id === 'a1')
  assert.ok(model)
  assert.ok(model.text)
  assert.ok(model.text.startsWith('visible line\n'))
  assert.ok(!model.text.includes('internal plan'))
  assert.ok(!model.text.includes('secret.txt'))
  assert.equal(model.text.length, 2001)
  assert.ok(model.text.endsWith('…'))
})

test('infers tool duration from duration when completedAt is absent', () => {
  const lines = [
    line({ type: 'session', id: 's3', timestamp: iso(1_000), cwd: '/w/repo' }),
    line({
      type: 'message',
      id: 'a1',
      timestamp: iso(10_000),
      message: {
        role: 'assistant',
        model: 'm',
        timestamp: 5_000,
        duration: 200,
        content: [{ type: 'toolCall', id: 'c1', name: 'grep', arguments: { q: 'x' } }],
      },
    }),
    line({
      type: 'message',
      id: 'r1',
      timestamp: iso(10_600),
      message: {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'grep',
        timestamp: 10_600,
        isError: false,
      },
    }),
  ]
  const rec = parseOmp(lines)
  assert.ok(rec)
  const model = rec.events.find((e) => e.type === 'model')
  assert.ok(model)
  assert.equal(model.start, 5_000)
  assert.equal(model.ms, 200)
  const tool = rec.events.find((e) => e.type === 'tool')
  assert.ok(tool)
  assert.equal(tool.start, 5_200)
  assert.equal(tool.ms, 5_400)
  assert.equal(tool.estimated, true)
})
