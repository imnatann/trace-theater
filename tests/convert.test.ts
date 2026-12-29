import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromTrace, toTrace } from '../src/studio/convert.ts'
import { summarize } from '../src/metrics.ts'
import { summarizeSession } from '../src/studio/aggregate.ts'
import { demos } from '../src/studio/demo.ts'

test('session replay never includes chat text or counts a synthetic root failure', () => {
  const record = demos(Date.now())[0]
  record.events[0].text = 'keep this private'
  record.events.push({
    id: 'root',
    start: record.started + 20,
    type: 'tool',
    name: 'read',
    error: true,
    estimated: true,
    ms: 31,
  })
  const trace = toTrace(record)
  assert.equal(new Set(trace.spans.map((s) => s.id)).size, trace.spans.length)
  assert.ok(!JSON.stringify(trace).includes('keep this private'))
  assert.equal(summarize(trace).errors.value, summarizeSession(record).errors)
  assert.equal(summarize(trace).tokens.value, summarizeSession(record).tokens)
  const round = fromTrace(trace)
  assert.equal(round.harness, record.harness)
  assert.equal(round.repo, record.repo)
  assert.equal(summarizeSession(round).calls, summarizeSession(record).calls)
  assert.equal(summarizeSession(round).tokens, summarizeSession(record).tokens)
  assert.ok(round.events.some((e) => e.estimated && e.ms === 31))
})

test('missing model data stays partial on replay', () => {
  const record = demos(Date.now())[0]
  record.events.push({ id: 'extra', type: 'model', name: 'other', start: record.started })
  record.events[1].costUsd = 1
  const metrics = summarize(toTrace(record))
  assert.equal(metrics.tokens.source, 'partial')
  assert.equal(metrics.cost.source, 'partial')
})
