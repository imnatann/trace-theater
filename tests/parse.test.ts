import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTraces } from '../src/parse.ts'
import type { Trace } from '../src/types.ts'

test('parses a native trace and orders spans by start with parent first', () => {
  const trace: Trace = {
    id: 't1',
    name: 'demo',
    spans: [
      {
        id: 'child',
        name: 'child',
        kind: 'llm',
        start: 0,
        end: 10,
        status: 'ok',
        parentId: 'root',
      },
      { id: 'other', name: 'other', kind: 'tool', start: 5, end: 8, status: 'ok' },
      { id: 'root', name: 'root', kind: 'agent', start: 0, end: 30, status: 'ok' },
    ],
  }
  const traces = parseTraces(JSON.stringify(trace))
  assert.equal(traces.length, 1)
  const [out] = traces
  assert.equal(out.id, 't1')
  assert.equal(out.name, 'demo')
  assert.deepEqual(
    out.spans.map((s) => s.id),
    ['root', 'child', 'other'],
  )
  assert.equal(out.spans[1].parentId, 'root')
  assert.equal(out.spans[0].kind, 'agent')
})

test('parses an array of native traces', () => {
  const mk = (id: string): Trace => ({
    id,
    name: id,
    spans: [{ id: `${id}-s`, name: 's', kind: 'other', start: 0, end: 5, status: 'ok' }],
  })
  const traces = parseTraces(JSON.stringify([mk('a'), mk('b')]))
  assert.deepEqual(
    traces.map((t) => t.id),
    ['a', 'b'],
  )
  assert.deepEqual(
    traces.map((t) => t.spans.length),
    [1, 1],
  )
})

test('parses OTLP JSON grouped by traceId with precise nanos and AnyValue attributes', () => {
  const otlp = {
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              {
                traceId: 'aaa',
                spanId: 'root',
                name: 'agent run',
                startTimeUnixNano: '1700000000123456789',
                endTimeUnixNano: '1700000000223456789',
                status: { code: 1 },
                attributes: [
                  { key: 'gen_ai.usage.input_tokens', value: { intValue: '10' } },
                  { key: 'gen_ai.usage.output_tokens', value: { intValue: '5' } },
                ],
              },
              {
                traceId: 'aaa',
                spanId: 'call',
                parentSpanId: 'root',
                name: 'llm call',
                startTimeUnixNano: '1700000000623456789',
                endTimeUnixNano: '1700000000723456789',
                status: { code: 2 },
                attributes: [
                  { key: 'gen_ai.operation.name', value: { stringValue: 'chat' } },
                  { key: 'flag', value: { boolValue: true } },
                  { key: 'count', value: { intValue: '42' } },
                ],
              },
              {
                traceId: 'bbb',
                spanId: 'other',
                name: 'other run',
                startTimeUnixNano: '1700000000000000000',
                endTimeUnixNano: '1700000001000000000',
              },
            ],
          },
        ],
      },
    ],
  }
  const traces = parseTraces(JSON.stringify(otlp))
  assert.equal(traces.length, 2)

  const a = traces.find((t) => t.id === 'aaa')
  assert.ok(a)
  assert.equal(a.spans.length, 2)
  const root = a.spans.find((s) => s.id === 'root')
  const call = a.spans.find((s) => s.id === 'call')
  assert.ok(root && call)
  assert.equal(root.start, 0)
  assert.equal(root.end, 100)
  assert.equal(root.status, 'ok')
  assert.equal(root.tokens, 15)
  assert.equal(call.start, 500)
  assert.equal(call.end, 600)
  assert.equal(call.parentId, 'root')
  assert.equal(call.status, 'error')
  assert.equal(call.attributes?.['gen_ai.operation.name'], 'chat')
  assert.equal(call.attributes?.flag, true)
  assert.equal(call.attributes?.count, 42)

  const b = traces.find((t) => t.id === 'bbb')
  assert.ok(b)
  assert.equal(b.spans.length, 1)
  assert.equal(b.spans[0].start, 0)
  assert.equal(b.spans[0].end, 1000)
})

test('parses JSONL trace envelopes and deduplicates repeated spans', () => {
  const root = { id: 's1', name: 'root', kind: 'agent', start: 0, end: 20, status: 'ok' }
  const child = {
    id: 's2',
    name: 'child',
    kind: 'tool',
    start: 5,
    end: 10,
    status: 'ok',
    parentId: 's1',
  }
  const jsonl = [
    JSON.stringify({ id: 't1', name: 'one', spans: [root] }),
    JSON.stringify({ id: 't1', name: 'one', spans: [root, child] }),
  ].join('\n')
  const traces = parseTraces(jsonl)
  assert.equal(traces.length, 1)
  assert.equal(traces[0].id, 't1')
  assert.deepEqual(
    traces[0].spans.map((s) => s.id),
    ['s1', 's2'],
  )
})

test('rejects conflicting span ids', () => {
  const trace = {
    id: 't1',
    name: 'dup',
    spans: [
      { id: 's1', name: 'a', kind: 'tool', start: 0, end: 10, status: 'ok' },
      { id: 's1', name: 'b', kind: 'tool', start: 2, end: 8, status: 'ok' },
    ],
  }
  assert.throws(() => parseTraces(JSON.stringify(trace)))
})

test('rejects cyclic parent links', () => {
  const trace = {
    id: 't1',
    name: 'cycle',
    spans: [
      { id: 'a', name: 'a', kind: 'agent', start: 0, end: 10, status: 'ok', parentId: 'b' },
      { id: 'b', name: 'b', kind: 'tool', start: 1, end: 9, status: 'ok', parentId: 'a' },
    ],
  }
  assert.throws(() => parseTraces(JSON.stringify(trace)))
})

test('rejects negative span duration', () => {
  const trace = {
    id: 't1',
    name: 'neg',
    spans: [{ id: 's1', name: 's', kind: 'tool', start: 10, end: 5, status: 'ok' }],
  }
  assert.throws(() => parseTraces(JSON.stringify(trace)))
})

test('rejects invalid JSON', () => {
  assert.throws(() => parseTraces('{not json'))
})

test('rejects a trace without spans', () => {
  assert.throws(() => parseTraces(JSON.stringify({ id: 't1', name: 'empty' })))
})

test('rejects more than 5000 spans', () => {
  const spans = Array.from({ length: 5001 }, (_, i) => ({
    id: `s${i}`,
    name: `span ${i}`,
    kind: 'tool',
    start: i,
    end: i + 1,
    status: 'ok',
  }))
  assert.throws(() => parseTraces(JSON.stringify({ id: 'big', name: 'big', spans })))
})
