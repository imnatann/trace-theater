import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Library } from '../src/local/library.ts'
import { serve } from '../src/local/server.ts'

const iso = (n: number) => new Date(n).toISOString()
const jsonl = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'

function ompSession(id: string, cwd: string | undefined, text: string, at = 1_000_000) {
  return jsonl([
    { type: 'session', id, timestamp: iso(at), ...(cwd ? { cwd } : {}) },
    {
      type: 'message',
      id: id + '-u1',
      timestamp: iso(at + 1_000),
      message: { role: 'user', timestamp: at + 1_000, content: text },
    },
    {
      type: 'message',
      id: id + '-a1',
      timestamp: iso(at + 5_000),
      message: {
        role: 'assistant',
        model: 'test-model',
        timestamp: at + 2_000,
        completedAt: at + 5_000,
        content: [{ type: 'text', text: 'reply' }],
      },
    },
  ])
}

test('scans OMP sessions, refreshes changed files and drops removed ones', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tt-lib-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'sessions')
  const repo = join(root, 'myrepo')
  await mkdir(dir, { recursive: true })
  await mkdir(repo, { recursive: true })
  const first = join(dir, 'one.jsonl')
  await writeFile(first, ompSession('s1', repo, 'first prompt'))
  await writeFile(join(dir, 'notes.txt'), 'ignore me')

  const lib = new Library([{ kind: 'omp', directory: dir }])
  await lib.scan()
  assert.equal(lib.state.scanning, false)
  assert.equal(lib.state.total, 1)
  assert.equal(lib.state.sessions.length, 1)
  const initial = lib.state.sessions[0]
  assert.equal(initial.harness, 'OMP')
  assert.equal(initial.repo, 'myrepo')
  assert.equal(initial.messages, 1)

  await appendFile(
    first,
    jsonl([
      {
        type: 'message',
        id: 's1-u2',
        timestamp: iso(2_000_000),
        message: { role: 'user', timestamp: 2_000_000, content: 'second prompt' },
      },
    ]),
  )
  await lib.scan()
  assert.equal(lib.state.sessions.length, 1)
  assert.equal(lib.state.sessions[0].messages, 2)

  await writeFile(join(dir, 'two.jsonl'), ompSession('s2', join(root, 'elsewhere'), 'other'))
  await lib.scan()
  assert.equal(lib.state.total, 2)
  assert.equal(lib.state.sessions.length, 2)

  await unlink(first)
  await lib.scan()
  assert.equal(lib.state.total, 1)
  assert.equal(lib.state.sessions.length, 1)
  assert.equal(lib.cache.size, 1)
  assert.equal(lib.state.sessions[0].repo, 'elsewhere')
})

test('scopes sessions to a repository by recorded working directory', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tt-repo-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'sessions')
  const repo = join(root, 'work', 'myrepo')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'inside.jsonl'), ompSession('in', repo, 'inside'))
  await writeFile(
    join(dir, 'nested.jsonl'),
    ompSession('nested', join(repo, 'packages', 'app'), 'nested'),
  )
  await writeFile(join(dir, 'outside.jsonl'), ompSession('out', join(root, 'other'), 'outside'))
  await writeFile(join(dir, 'unknown.jsonl'), ompSession('unknown', undefined, 'no cwd'))

  const scoped = new Library([{ kind: 'omp', directory: dir }], repo)
  await scoped.scan()
  assert.deepEqual(scoped.state.sessions.map((s) => s.repo).sort(), ['app', 'myrepo'])

  const all = new Library([{ kind: 'omp', directory: dir }])
  await all.scan()
  assert.deepEqual(all.state.sessions.map((s) => s.repo).sort(), [
    'app',
    'myrepo',
    'other',
    'unknown',
  ])
})

test('keeps text out of recordings and redacts secrets when chat is requested', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tt-chat-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'sessions')
  const repo = join(root, 'myrepo')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'chat.jsonl'),
    jsonl([
      { type: 'session', id: 'chat', timestamp: iso(1_000_000), cwd: repo },
      {
        type: 'message',
        id: 'u1',
        timestamp: iso(1_001_000),
        message: { role: 'user', timestamp: 1_001_000, content: 'hello sk-abcdefghijklmnop' },
      },
      {
        type: 'message',
        id: 'a1',
        timestamp: iso(1_006_000),
        message: {
          role: 'assistant',
          model: 'test-model',
          timestamp: 1_002_000,
          completedAt: 1_006_000,
          content: [
            { type: 'thinking', thinking: 'private thought' },
            { type: 'text', text: 'visible reply' },
            {
              type: 'toolCall',
              id: 'tc1',
              name: 'read',
              arguments: { path: 'secret-arg-value.txt' },
            },
          ],
        },
      },
    ]),
  )
  const lib = new Library([{ kind: 'omp', directory: dir }])
  await lib.scan()
  const id = lib.state.sessions[0].id

  assert.equal(await lib.lookup('missing', false), undefined)
  const hidden = await lib.lookup(id, false)
  assert.ok(hidden)
  assert.ok(hidden.events.every((event) => !('text' in event)))
  assert.equal(JSON.stringify(hidden).includes('sk-abcdefghijklmnop'), false)
  assert.equal(JSON.stringify(hidden).includes('visible reply'), false)

  const shown = await lib.lookup(id, true)
  assert.ok(shown)
  const user = shown.events.find((event) => event.type === 'user')
  assert.equal(user?.text, 'hello [redacted]')
  const model = shown.events.find((event) => event.type === 'model')
  assert.equal(model?.text, 'visible reply')
  const tool = shown.events.find((event) => event.type === 'tool')
  assert.equal(tool?.name, 'read')
  assert.ok(tool && !('text' in tool))
  const revealed = JSON.stringify(shown)
  assert.equal(revealed.includes('sk-abcdefghijklmnop'), false)
  assert.equal(revealed.includes('private thought'), false)
  assert.equal(revealed.includes('secret-arg-value'), false)
})

type Reply = { status: number; headers: Record<string, unknown>; body: string }

const call = (base: string, path: string, headers: Record<string, string> = {}, method = 'GET') => {
  const { promise, resolve, reject } = Promise.withResolvers<Reply>()
  const origin = new URL(base)
  const req = request(
    { hostname: origin.hostname, port: origin.port, path, method, headers, agent: false },
    (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    },
  )
  req.on('error', reject)
  req.end()
  return promise
}

test('serves the local UI with token injection and request guards', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tt-serve-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'sessions')
  const repo = join(root, 'myrepo')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'one.jsonl'),
    jsonl([
      { type: 'session', id: 'one', timestamp: iso(1_000_000), cwd: repo },
      {
        type: 'message',
        id: 'u1',
        timestamp: iso(1_001_000),
        message: { role: 'user', timestamp: 1_001_000, content: 'hello sk-abcdefghijklmnop' },
      },
      {
        type: 'message',
        id: 'a1',
        timestamp: iso(1_006_000),
        message: {
          role: 'assistant',
          model: 'test-model',
          timestamp: 1_002_000,
          completedAt: 1_006_000,
          content: [{ type: 'text', text: 'visible reply' }],
        },
      },
    ]),
  )
  const lib = new Library([{ kind: 'omp', directory: dir }])
  await lib.scan()
  const assets = {
    '/index.html': Buffer.from(
      '<!doctype html><html><head><title>Trace Theater</title></head><body></body></html>',
    ).toString('base64'),
    '/app.js': Buffer.from('console.log(1)').toString('base64'),
  }
  const { server, url } = await serve(assets, lib)
  try {
    const index = await call(url, '/')
    assert.equal(index.status, 200)
    assert.match(String(index.headers['content-type']), /^text\/html/)
    assert.equal(index.headers['cache-control'], 'no-store')
    assert.equal(index.headers['x-content-type-options'], 'nosniff')
    assert.match(String(index.headers['content-security-policy']), /default-src 'self'/)
    const token = /<head><meta name="tt-local" content="([0-9a-f]{48})">/.exec(index.body)?.[1]
    assert.ok(token)

    assert.equal((await call(url, '/', { host: 'evil.example' })).status, 403)
    assert.equal((await call(url, '/', { origin: 'http://evil.example' })).status, 403)
    assert.equal((await call(url, '/', { origin: new URL(url).origin })).status, 200)
    assert.equal((await call(url, '/', {}, 'POST')).status, 405)
    assert.equal((await call(url, '/missing.js')).status, 404)

    const script = await call(url, '/app.js')
    assert.equal(script.status, 200)
    assert.match(String(script.headers['content-type']), /^text\/javascript/)
    assert.equal(script.body, 'console.log(1)')

    assert.equal((await call(url, '/api/index')).status, 403)
    assert.equal((await call(url, '/api/index', { 'x-trace-theater': 'wrong' })).status, 403)
    const api = { 'x-trace-theater': token }
    const indexApi = await call(url, '/api/index', api)
    assert.equal(indexApi.status, 200)
    assert.match(String(indexApi.headers['content-type']), /^application\/json/)
    const state = JSON.parse(indexApi.body)
    assert.equal(state.sessions.length, 1)
    assert.equal((await call(url, `/api/index?version=${state.version}`, api)).status, 204)
    assert.equal((await call(url, `/api/index?version=${state.version + 1}`, api)).status, 200)

    const id = state.sessions[0].id
    const hidden = await call(url, `/api/session?id=${encodeURIComponent(id)}`, api)
    assert.equal(hidden.status, 200)
    assert.ok(
      JSON.parse(hidden.body).events.every((event: { text?: string }) => event.text === undefined),
    )
    const shown = await call(url, `/api/session?id=${encodeURIComponent(id)}&chat=1`, api)
    assert.equal(shown.status, 200)
    assert.equal(
      JSON.parse(shown.body).events.find((event: { type: string }) => event.type === 'user').text,
      'hello [redacted]',
    )
    assert.equal((await call(url, '/api/session?id=missing', api)).status, 404)
    assert.equal((await call(url, '/api/nope', api)).status, 404)
  } finally {
    const { promise, resolve } = Promise.withResolvers<void>()
    server.close(() => resolve())
    await promise
  }
})

test('directory adapter picks up custom harness and repo labels and strips payloads', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tt-trace-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const lib = new Library([{ kind: 'traces', directory: root }])
  const sample = {
    id: 'r',
    name: 'demo',
    spans: [
      {
        id: 'root',
        name: 'workflow',
        kind: 'agent',
        start: 0,
        end: 100,
        status: 'ok',
        attributes: { harness: 'My agent', repo: 'tiny' },
      },
      {
        id: 'm',
        name: 'reply',
        kind: 'llm',
        start: 30,
        end: 100,
        status: 'ok',
        parentId: 'root',
        tokens: 500,
        input: 'do not retain',
      },
    ],
  }
  await writeFile(join(root, 'trace.json'), JSON.stringify(sample))
  await lib.scan()
  assert.equal(lib.state.sessions.length, 1)
  const [s] = lib.state.sessions
  assert.equal(s.repo, 'tiny')
  assert.equal(s.harness, 'My agent')
  assert.equal(s.active, 70)
  assert.equal(s.tokens, 500)
  const detail = await lib.lookup(s.id, true)
  assert.ok(detail)
  assert.equal(detail.events[0].start - detail.started, 30)
  assert.ok(!JSON.stringify(detail).includes('do not retain'))
})
