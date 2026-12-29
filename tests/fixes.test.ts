import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, link, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Library } from '../src/local/library.ts'
import { serve } from '../src/local/server.ts'
import { fixes, decision, evidence } from '../src/local/fixes.ts'
import { rules } from '../src/studio/fixes.ts'
import { demos } from '../src/studio/demo.ts'
import { summarizeSession } from '../src/studio/aggregate.ts'

function fixture(repo?: string) {
  const lib = new Library([], repo)
  const rec = demos(Date.now()).find((s) => s.id === 'demo-cart-before')!
  rec.id = 'omp-abc'
  lib.lookup = async (id) => (id === rec.id ? rec : undefined)
  const s = summarizeSession(rec)
  const data = {
    action: 'apply',
    kind: 'repeats',
    subject: 'test_runner',
    id: s.id,
    file: 'AGENTS.md',
    calls: s.calls,
    ended: s.ended,
  }
  return { lib, data, rec }
}
const choose = async () =>
  JSON.stringify({ rule: 'tests', reason: 'Demo analysis. Never put this sentence in the file.' })
const revert = { action: 'undo', file: 'AGENTS.md', rule: 'tests' }
test('model sees only numeric evidence and categories, never private labels or chat', () => {
  const { rec } = fixture()
  rec.events.push({
    id: 'sensitive',
    name: 'sensitive tool',
    type: 'tool',
    start: 1,
    text: 'sensitive',
  })
  const prompt = evidence(rec, 'repeats', 'test_runner', ['tests'])
  assert.doesNotMatch(prompt, /sensitive|orbit|cart|test_runner|omp-abc|GPT-5/)
  assert.match(prompt, /"repeats":2/)
  for (const reply of ['yes', '{}', '{"rule":"retry","reason":"invalid"}', '{"rule":"tests"}'])
    assert.throws(() => decision(reply, ['tests']))
})
test('rejects stale sessions and paths, applies an approved rule once and restores original instructions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tt-agent-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { lib, data } = fixture(dir)
  const file = join(dir, 'AGENTS.md')
  const original = 'Keep all my rules.\r\n'
  await writeFile(file, original)
  const agent = fixes(lib, choose)
  await assert.rejects(agent.change({ ...data, file: '../AGENTS.md' }))
  await assert.rejects(agent.change({ ...data, file: 'CLAUDE.md' }))
  await assert.rejects(agent.change({ ...data, ended: 0 }))
  await assert.rejects(agent.change({ ...data, id: 'traces-other' }))
  await assert.rejects(fixes(fixture().lib, choose).change(data))
  await agent.change(data)
  const contents = await readFile(file, 'utf8')
  assert.ok(contents.startsWith(original))
  assert.ok(contents.includes(rules.tests))
  assert.ok(!contents.includes('Demo analysis'))
  await assert.rejects(agent.change(data))
  const restarted = fixes(lib, choose)
  assert.deepEqual((await restarted.status()).active, [{ rule: 'tests', file: 'AGENTS.md' }])
  await writeFile(file, contents + 'More user edits.')
  await restarted.change(revert)
  assert.equal(await readFile(file, 'utf8'), original + 'More user edits.')
  await assert.rejects(restarted.change(revert))
  await unlink(file)
  await agent.change(data)
  await agent.change(revert)
  await assert.rejects(readFile(file), { code: 'ENOENT' })
})
test('concurrent edits, hard links and declined suggestions do not overwrite files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tt-agent-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { lib, data } = fixture(dir)
  const file = join(dir, 'AGENTS.md')
  await fixes(lib, async () => '{"rule":"skip","reason":"uncertain"}').change(data)
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await writeFile(file, 'abc')
  await assert.rejects(
    fixes(lib, async () => {
      await writeFile(file, 'updated')
      return choose()
    }).change(data),
  )
  await link(file, join(dir, 'other'))
  await assert.rejects(fixes(lib, choose).change(data))
  assert.equal(await readFile(file, 'utf8'), 'updated')
})
test('API requires the same origin, app token, JSON and scoped project', async (t) => {
  const { lib, data } = fixture()
  const { server, url } = await serve(
    { '/index.html': Buffer.from('<head>').toString('base64') },
    lib,
    0,
    fixes(lib, choose),
  )
  t.after(() => server.close())
  const token = (await (await fetch(url)).text()).match(/content="(.*?)"/)![1]
  const headers = {
    'Content-Type': 'application/json',
    'X-Trace-Theater': token,
    Origin: new URL(url).origin,
  }
  const post = async (extra: Record<string, string>) =>
    (
      await fetch(url + 'api/fixes', {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(data),
      })
    ).status
  assert.equal(await post({ Origin: 'https://example.com' }), 403)
  assert.equal(await post({ 'X-Trace-Theater': 'bad' }), 403)
  assert.equal(await post({ 'Content-Type': 'text/plain' }), 403)
  assert.equal(await post({}), 400)
})
