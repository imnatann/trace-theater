import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseTraces } from '../src/parse.ts'
import { atTime, firstFocus, nextError } from '../src/playback.ts'

function demo(name: string) {
  const source = readFileSync(
    new URL('../public/examples/' + name + '.json', import.meta.url),
    'utf8',
  )
  return parseTraces(source)[0]
}
test('failed tool opens first and has an explicit successful retry', () => {
  const t = demo('research')
  const failed = firstFocus(t)
  assert.equal(failed.status, 'error')
  assert.equal(atTime(t, failed.start), failed)
  const retry = t.spans.find((s) => s.retryOf === failed.id)!
  assert.equal(retry.status, 'ok')
  assert.equal(atTime(t, retry.start), retry)
  assert.equal(nextError(t, retry, retry.start), failed)
})
test('all examples round-trip through native export', () => {
  for (const name of ['research', 'research-v2', 'checkout', 'support']) {
    const t = demo(name)
    assert.deepEqual(parseTraces(JSON.stringify(t)), [t])
  }
})
test('non-error trace starts at the root', () => {
  const t = demo('support')
  assert.equal(firstFocus(t), t.spans[0])
  assert.equal(nextError(t, t.spans[0], 0), undefined)
})
test('empty trace never reaches the player', () => {
  for (const val of [[], { id: 't', name: 'bad', spans: [] }, { resourceSpans: [] }]) {
    assert.throws(() => parseTraces(JSON.stringify(val)))
  }
})
