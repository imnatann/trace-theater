import test from 'node:test'
import assert from 'node:assert/strict'
import { experiment, findings } from '../src/studio/insights.ts'
import type { Finding } from '../src/studio/insights.ts'
import type { Bucket, Summary } from '../src/studio/data.ts'

function bucket(name: string, patch: Partial<Bucket> = {}): Bucket {
  return {
    name,
    calls: 0,
    errors: 0,
    ms: 0,
    measured: 0,
    tokens: 0,
    cache: 0,
    repeats: 0,
    ...patch,
  }
}

function session(id: string, started: number, patch: Partial<Summary> = {}): Summary {
  return {
    id,
    repo: 'demo',
    harness: 'demo',
    started,
    ended: started + 1_000,
    active: 1_000,
    tokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    partial: false,
    messages: 1,
    backgroundTokens: 0,
    calls: 0,
    errors: 0,
    repeats: 0,
    models: [],
    tools: [],
    overhead: [],
    skipped: 0,
    ...patch,
  }
}

function sample(): Summary[] {
  return [
    session('s1', 1_000, {
      input: 1_000,
      calls: 15,
      errors: 3,
      repeats: 4,
      backgroundTokens: 10_000,
      tools: [
        bucket('Read', { calls: 10, repeats: 4, ms: 500, measured: 2 }),
        bucket('Bash', { calls: 5, errors: 3, ms: 6_000, measured: 3_000 }),
      ],
      overhead: [
        bucket('Title', { calls: 10, tokens: 8_000 }),
        bucket('Summary', { calls: 2, tokens: 2_000 }),
      ],
    }),
    session('s2', 2_000, {
      input: 4_000,
      calls: 10,
      errors: 1,
      repeats: 2,
      backgroundTokens: 5_000,
      tools: [
        bucket('Read', { calls: 6, repeats: 2, ms: 700, measured: 1 }),
        bucket('Bash', { calls: 4, errors: 1, ms: 4_000, measured: 2_000 }),
      ],
      overhead: [
        bucket('Title', { calls: 5, tokens: 4_000 }),
        bucket('Summary', { calls: 1, tokens: 1_000 }),
      ],
    }),
  ]
}

function mustFind(list: Finding[], kind: Finding['kind']): Finding {
  const found = list.find((f) => f.kind === kind)
  if (!found) throw new Error(`Missing ${kind} finding`)
  return found
}

test('findings ranks all five patterns with cited amounts', () => {
  const sessions = sample()
  const result = findings(sessions)
  assert.deepEqual(
    result.map((f) => f.kind),
    ['failures', 'overhead', 'latency', 'repeats', 'context'],
  )

  const failures = mustFind(result, 'failures')
  assert.equal(failures.title, 'Bash failures')
  assert.equal(failures.sessionId, 's1')
  assert.match(failures.evidence, /4 of 9 calls \(44%\)/)

  const repeats = mustFind(result, 'repeats')
  assert.equal(repeats.title, 'Repeated Read calls')
  assert.equal(repeats.sessionId, 's1')
  assert.match(repeats.evidence, /6 times across 16 calls/)
  assert.match(repeats.evidence, /can be legitimate/)
  assert.doesNotMatch(repeats.evidence, /waste/i)

  const latency = mustFind(result, 'latency')
  assert.equal(latency.title, 'Most time in Bash')
  assert.equal(latency.sessionId, 's1')
  assert.match(latency.evidence, /10\.0 s/)
  assert.match(latency.evidence, /5\.00 s estimated/)

  const overhead = mustFind(result, 'overhead')
  assert.equal(overhead.title, 'Background tokens for Title')
  assert.equal(overhead.sessionId, 's1')
  assert.match(overhead.evidence, /12,000 of 15,000 uncached background tokens \(80%\)/)

  const context = mustFind(result, 'context')
  assert.equal(context.title, 'Fresh input difference')
  assert.equal(context.sessionId, 's2')
  assert.match(context.evidence, /1,000 to 4,000 tokens across 2 sessions \(\+300%\)/)

  for (const f of result) {
    assert.ok(sessions.some((s) => s.id === f.sessionId))
    assert.doesNotMatch(f.evidence, /waste|savings?/i)
    assert.doesNotMatch(f.action, /waste|savings?/i)
  }
})

test('context growth uses start order and ignores non-growth', () => {
  const late = session('late', 2_000, { input: 2_000 })
  const early = session('early', 1_000, { input: 1_000 })
  const context = mustFind(findings([late, early]), 'context')
  assert.equal(context.sessionId, 'late')
  assert.match(context.evidence, /from 1,000 to 2,000 tokens/)

  const flat = findings([
    session('a', 1_000, { input: 2_000 }),
    session('b', 2_000, { input: 1_000 }),
  ])
  assert.equal(
    flat.some((f) => f.kind === 'context'),
    false,
  )
})

test('returns no findings without signals', () => {
  assert.deepEqual(findings([]), [])
  assert.deepEqual(
    findings([session('solo', 1_000, { tools: [bucket('Read', { calls: 2 })] })]),
    [],
  )
})

test('falls back to session totals when tool buckets are absent', () => {
  const result = findings([session('solo', 1_000, { calls: 8, errors: 2, repeats: 3 })])
  const failures = mustFind(result, 'failures')
  assert.equal(failures.title, 'Tool failures')
  assert.equal(failures.sessionId, 'solo')
  const repeats = mustFind(result, 'repeats')
  assert.equal(repeats.title, 'Repeated tool calls')
  assert.equal(repeats.sessionId, 'solo')
})

test('experiment proposes one harness change with baseline and metric', () => {
  const sessions = sample()
  for (const focus of findings(sessions)) {
    const markdown = experiment(sessions, focus)
    assert.match(markdown, /^# Experiment: /)
    assert.match(markdown, /Harness change/)
    assert.match(markdown, /Baseline/)
    assert.ok(markdown.includes(focus.evidence))
    assert.ok(markdown.includes(focus.metric))
    assert.match(markdown, /same tasks/)
    assert.doesNotMatch(markdown, /will (reduce|save|improve)|guarantee|estimated savings/i)
  }

  const failure = mustFind(findings(sessions), 'failures')
  const markdown = experiment(sessions, failure)
  assert.match(markdown, /Validate arguments before running Bash calls/)
  assert.match(
    markdown,
    /Most affected session `s1`: 3 of 5 calls failed; all sessions: 4 of 9 calls failed\./,
  )
})

test('cache hits do not hide the largest uncached background task', () => {
  const rows = [
    session('s', 1000, {
      overhead: [
        bucket('predict', { tokens: 9000, cache: 8900 }),
        bucket('probe', { tokens: 1900, cache: 100 }),
      ],
    }),
  ]
  const focus = mustFind(findings(rows), 'overhead')
  assert.equal(focus.subject, 'probe')
  assert.match(focus.evidence, /1,800 of 1,900 uncached/)
})
