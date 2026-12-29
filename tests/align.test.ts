import { test } from 'node:test'
import assert from 'node:assert/strict'
import { align } from '../src/align.ts'
import type { Kind, Span, Trace } from '../src/types.ts'

const span = (id: string, name: string, kind: Kind, extra: Partial<Span> = {}): Span => ({
  id,
  name,
  kind,
  start: 0,
  end: 10,
  status: 'ok',
  ...extra,
})
const trace = (id: string, spans: Span[]): Trace => ({ id, name: id, spans })

test('aligns nested spans by hierarchy and kind + name, ignoring root agent labels and ids', () => {
  const a = trace('a', [
    span('r1', 'planner', 'agent', { end: 100 }),
    span('t1', 'think', 'llm', { parentId: 'r1', start: 0, end: 20 }),
    span('s1', 'search', 'tool', { parentId: 'r1', start: 20, end: 40 }),
  ])
  const b = trace('b', [
    span('root', 'planner-v2', 'agent', { end: 100 }),
    span('x', 'think', 'llm', { parentId: 'root', start: 0, end: 20 }),
    span('y', 'search', 'tool', { parentId: 'root', start: 25, end: 45 }),
  ])
  const pairs = align(a, b)
  assert.deepEqual(
    pairs.map((p) => [p.a?.name, p.b?.name, p.depth, p.change]),
    [
      ['planner', 'planner-v2', 0, 'unchanged'],
      ['think', 'think', 1, 'unchanged'],
      ['search', 'search', 1, 'changed'],
    ],
  )
  assert.equal(new Set(pairs.map((p) => p.key)).size, pairs.length)
})

test('removed spans stay in sequence and added spans follow with their subtrees', () => {
  const a = trace('a', [
    span('r', 'root', 'agent'),
    span('a1', 'first', 'tool', { parentId: 'r' }),
    span('b1', 'gone', 'tool', { parentId: 'r' }),
    span('b2', 'gone-child', 'llm', { parentId: 'b1' }),
    span('c1', 'third', 'tool', { parentId: 'r' }),
  ])
  const b = trace('b', [
    span('r', 'root', 'agent'),
    span('a1', 'first', 'tool', { parentId: 'r' }),
    span('c1', 'third', 'tool', { parentId: 'r' }),
    span('d1', 'new', 'retrieval', { parentId: 'r' }),
    span('d2', 'new-child', 'tool', { parentId: 'd1' }),
  ])
  const pairs = align(a, b)
  assert.deepEqual(
    pairs.map((p) => [p.a?.name ?? null, p.b?.name ?? null, p.depth, p.change]),
    [
      ['root', 'root', 0, 'unchanged'],
      ['first', 'first', 1, 'unchanged'],
      ['gone', null, 1, 'removed'],
      ['gone-child', null, 2, 'removed'],
      ['third', 'third', 1, 'unchanged'],
      [null, 'new', 1, 'added'],
      [null, 'new-child', 2, 'added'],
    ],
  )
})

test('duplicates pair deterministically by sibling occurrence', () => {
  const a = trace('a', [
    span('r', 'root', 'agent'),
    span('f1', 'fetch', 'tool', { parentId: 'r', start: 1 }),
    span('f2', 'fetch', 'tool', { parentId: 'r', start: 2 }),
    span('f3', 'fetch', 'tool', { parentId: 'r', start: 3 }),
  ])
  const b = trace('b', [
    span('r', 'root', 'agent'),
    span('g1', 'fetch', 'tool', { parentId: 'r', start: 1 }),
    span('g2', 'fetch', 'tool', { parentId: 'r', start: 9 }),
  ])
  const first = align(a, b)
  assert.deepEqual(
    first.map((p) => [p.a?.id ?? null, p.b?.id ?? null, p.change]),
    [
      ['r', 'r', 'unchanged'],
      ['f1', 'g1', 'unchanged'],
      ['f2', 'g2', 'changed'],
      ['f3', null, 'removed'],
    ],
  )
  assert.deepEqual(align(a, b), first)
})

test('retries only align with retries', () => {
  const a = trace('a', [
    span('r', 'root', 'agent'),
    span('f1', 'fetch', 'tool', { parentId: 'r', status: 'error', error: 'boom' }),
    span('f2', 'fetch', 'tool', { parentId: 'r', retryOf: 'f1', start: 10, end: 20 }),
  ])
  const b = trace('b', [
    span('r', 'root', 'agent'),
    span('g1', 'fetch', 'tool', { parentId: 'r', start: 5, end: 15 }),
    span('g2', 'fetch', 'tool', { parentId: 'r', retryOf: 'g1', start: 10, end: 20 }),
  ])
  const pairs = align(a, b)
  assert.deepEqual(
    pairs.map((p) => [p.a?.id ?? null, p.b?.id ?? null, p.change]),
    [
      ['r', 'r', 'unchanged'],
      ['f1', 'g1', 'fixed'],
      ['f2', 'g2', 'unchanged'],
    ],
  )
  // A retry with no retry counterpart is removed, never matched to a plain span.
  const onlyPlain = trace('b2', [
    span('r', 'root', 'agent'),
    span('g1', 'fetch', 'tool', { parentId: 'r' }),
  ])
  assert.deepEqual(
    align(a, onlyPlain).map((p) => [p.a?.id ?? null, p.b?.id ?? null, p.change]),
    [
      ['r', 'r', 'unchanged'],
      ['f1', 'g1', 'fixed'],
      ['f2', null, 'removed'],
    ],
  )
})

test('status transitions and changed fields', () => {
  const base = (extra: Partial<Span> = {}) => span('s', 'op', 'tool', extra)
  const pair = (x: Partial<Span>, y: Partial<Span>) =>
    align(trace('a', [base(x)]), trace('b', [base(y)]))[0].change

  assert.equal(pair({ status: 'error', error: 'x' }, { status: 'ok' }), 'fixed')
  assert.equal(pair({ status: 'ok' }, { status: 'error', error: 'x' }), 'regressed')
  assert.equal(pair({ status: 'error', error: 'x' }, { status: 'error', error: 'x' }), 'unchanged')
  assert.equal(pair({ status: 'error', error: 'x' }, { status: 'error', error: 'y' }), 'changed')
  assert.equal(pair({ start: 0, end: 10 }, { start: 1, end: 11 }), 'changed')
  assert.equal(pair({ start: 0, end: 10 }, { start: 0, end: 11 }), 'changed')
  assert.equal(pair({ tokens: 10 }, { tokens: 11 }), 'changed')
  assert.equal(
    pair({ tokens: 10, tokensPartial: false }, { tokens: 10, tokensPartial: true }),
    'changed',
  )
  assert.equal(pair({ costUsd: 0.1 }, { costUsd: 0.2 }), 'changed')
  assert.equal(
    pair({ input: { q: 1 }, output: 'a' }, { input: { q: 2 }, output: 'b' }),
    'unchanged',
  )
})

test('handles 5k spans including deep chains without recursion limits', () => {
  const mk = (prefix: string, n: number): Trace => {
    const spans: Span[] = []
    for (let i = 0; i < n; i++) {
      spans.push(
        span(`${prefix}${i}`, 'step', 'tool', { parentId: i ? `${prefix}${i - 1}` : undefined }),
      )
    }
    return trace(prefix, spans)
  }
  const a = mk('a', 5000)
  const b = mk('b', 5000)
  const pairs = align(a, b)
  assert.equal(pairs.length, 5000)
  assert.equal(pairs[4999].depth, 4999)
  assert.equal(pairs[4999].change, 'unchanged')
})
