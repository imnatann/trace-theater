import { test } from 'node:test'
import assert from 'node:assert/strict'
import { combineBuckets, summarizeSession } from '../src/studio/aggregate.ts'
import type { Activity, Bucket, Recording } from '../src/studio/data.ts'

function recording(events: Activity[], started = 1000): Recording {
  return { id: 'r1', parent: 'p1', repo: 'synthetic', harness: 'test', started, events, skipped: 2 }
}

test('active unions measured and estimated intervals without idle gaps', () => {
  const r = recording([
    { id: 'm', type: 'model', name: 'gpt-5', start: 1000, ms: 100, tokens: 10, costUsd: 0.01 },
    { id: 't1', type: 'tool', name: 'read', start: 1050, ms: 100 },
    { id: 't2', type: 'tool', name: 'write', start: 1200, ms: 50, estimated: true },
    { id: 'u', type: 'user', name: 'prompt', start: 1400, text: 'hi' },
  ])
  const s = summarizeSession(r)
  // [1000,1150] overlaps, gap 1150-1200, [1200,1250] estimated, gap 1250-1400.
  assert.equal(s.active, 200)
  assert.equal(s.ended, 1400)
  assert.equal(s.messages, 1)
  assert.equal(s.calls, 2)
  assert.equal(s.skipped, 2)
  assert.equal(s.parent, 'p1')
})

test('multi-model and background usage aggregate tokens, caches, costs, and ordering', () => {
  const r = recording(
    [
      {
        id: 'm1',
        type: 'model',
        name: 'gpt-5',
        start: 0,
        ms: 200,
        tokens: 1000,
        input: 100,
        output: 200,
        cacheRead: 300,
        cacheWrite: 50,
        costUsd: 0.01,
      },
      {
        id: 'm2',
        type: 'model',
        name: 'claude',
        start: 200,
        ms: 100,
        input: 50,
        output: 100,
        cacheRead: 20,
        cacheWrite: 10,
        costUsd: 0.02,
      },
      {
        id: 'b1',
        type: 'background',
        name: 'compaction',
        model: 'claude',
        start: 300,
        ms: 50,
        estimated: true,
        input: 10,
        output: 5,
        cacheRead: 5,
        costUsd: 0.005,
      },
      {
        id: 'b2',
        type: 'background',
        name: 'autocomplete',
        model: 'gpt-5',
        start: 400,
        tokens: 200,
        cacheRead: 50,
        costUsd: 0.001,
      },
    ],
    0,
  )
  const s = summarizeSession(r)
  assert.equal(s.tokens, 1400)
  assert.equal(s.backgroundTokens, 220)
  assert.equal(s.input, 160)
  assert.equal(s.output, 305)
  assert.equal(s.cacheRead, 375)
  assert.equal(s.cacheWrite, 60)
  assert.equal(s.partial, false)
  assert.ok(Math.abs((s.costUsd ?? -1) - 0.036) < 1e-9)
  assert.equal(s.calls, 0)
  assert.equal(s.ended, 400)
  assert.equal(s.active, 350)

  assert.deepEqual(
    s.models.map((b) => [b.name, b.calls, b.tokens, b.cache, b.ms, b.measured]),
    [
      ['gpt-5', 2, 1200, 400, 200, 200],
      ['claude', 2, 200, 35, 150, 100],
    ],
  )
  assert.deepEqual(
    s.overhead.map((b) => [b.name, b.calls, b.tokens, b.cache, b.ms, b.measured]),
    [
      ['compaction', 1, 20, 5, 50, 0],
      ['autocomplete', 1, 200, 50, 0, 0],
    ],
  )
})

test('fallback component sum includes cache, explicit total wins, explicit zero is complete', () => {
  const r = recording([
    {
      id: 'a',
      type: 'model',
      name: 'm',
      start: 0,
      input: 100,
      output: 50,
      cacheRead: 25,
      cacheWrite: 10,
      costUsd: 1,
    },
    { id: 'b', type: 'model', name: 'm', start: 10, tokens: 0, costUsd: 0 },
  ])
  const s = summarizeSession(r)
  assert.equal(s.tokens, 185)
  assert.equal(s.input, 100)
  assert.equal(s.output, 50)
  assert.equal(s.cacheRead, 25)
  assert.equal(s.cacheWrite, 10)
  assert.equal(s.partial, false)
  assert.equal(s.costUsd, 1)
  assert.deepEqual(
    s.models.map((b) => [b.name, b.calls, b.tokens, b.cache]),
    [['m', 2, 185, 35]],
  )

  const explicit = summarizeSession(
    recording([
      {
        id: 'c',
        type: 'model',
        name: 'm',
        start: 0,
        tokens: 500,
        input: 10,
        output: 20,
        cacheRead: 30,
      },
    ]),
  )
  assert.equal(explicit.tokens, 500)
  assert.equal(explicit.cacheRead, 30)
  assert.equal(explicit.partial, false)
})

test('partial token data sets partial and missing cost hides total cost', () => {
  const r = recording([
    { id: 'a', type: 'model', name: 'm', start: 0, tokens: 50, costUsd: 0.25 },
    { id: 'b', type: 'background', name: 'idle', model: 'm', start: 10 },
    { id: 't', type: 'tool', name: 'read', start: 20, ms: 5, tokens: 999, costUsd: 5 },
  ])
  const s = summarizeSession(r)
  assert.equal(s.partial, true)
  assert.equal(s.tokens, 50)
  assert.equal(s.backgroundTokens, 0)
  assert.equal(s.costUsd, undefined)
  assert.deepEqual(
    s.models.map((b) => [b.name, b.calls, b.tokens]),
    [['m', 2, 50]],
  )
  assert.deepEqual(
    s.overhead.map((b) => [b.name, b.calls, b.tokens]),
    [['idle', 1, 0]],
  )
})

test('tools sort by ms and errors and repeats come only from tools', () => {
  const r = recording([
    { id: 'a', type: 'tool', name: 'read', start: 0, ms: 20, error: true },
    { id: 'b', type: 'tool', name: 'write', start: 20, ms: 100 },
    { id: 'c', type: 'tool', name: 'read', start: 120, ms: 50, estimated: true, repeat: true },
    { id: 'd', type: 'model', name: 'm', start: 170, ms: 10, tokens: 5, error: true, repeat: true },
    { id: 'e', type: 'model', name: 'm', start: 180, ms: 10, tokens: 5 },
  ])
  const s = summarizeSession(r)
  assert.equal(s.calls, 3)
  assert.equal(s.errors, 1)
  assert.equal(s.repeats, 1)
  assert.deepEqual(
    s.tools.map((b) => [b.name, b.calls, b.errors, b.repeats, b.ms, b.measured]),
    [
      ['write', 1, 0, 0, 100, 100],
      ['read', 2, 1, 1, 70, 20],
    ],
  )
  assert.deepEqual(
    s.models.map((b) => [b.calls, b.errors, b.repeats, b.ms]),
    [[2, 0, 0, 20]],
  )
})

test('combineBuckets merges same names without mutating input', () => {
  const input: Bucket[] = [
    { name: 'read', calls: 2, errors: 1, ms: 20, measured: 10, tokens: 5, cache: 2, repeats: 1 },
    { name: 'write', calls: 1, errors: 0, ms: 50, measured: 50, tokens: 8, cache: 3, repeats: 0 },
    { name: 'read', calls: 1, errors: 0, ms: 30, measured: 0, tokens: 7, cache: 4, repeats: 2 },
  ]
  const merged = combineBuckets(input)
  assert.deepEqual(merged, [
    { name: 'read', calls: 3, errors: 1, ms: 50, measured: 10, tokens: 12, cache: 6, repeats: 3 },
    { name: 'write', calls: 1, errors: 0, ms: 50, measured: 50, tokens: 8, cache: 3, repeats: 0 },
  ])
  assert.deepEqual(
    input.map((b) => b.calls),
    [2, 1, 1],
  )
  assert.deepEqual(combineBuckets([]), [])
})

test('empty recording has no active time and zero known cost', () => {
  const s = summarizeSession(recording([], 500))
  assert.equal(s.ended, 500)
  assert.equal(s.active, 0)
  assert.equal(s.tokens, 0)
  assert.equal(s.partial, false)
  assert.equal(s.costUsd, 0)
  assert.deepEqual(s.tools, [])
  assert.deepEqual(s.models, [])
  assert.deepEqual(s.overhead, [])
})
