import { gunzipSync } from 'node:zlib'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import type { Library } from './library.ts'
import { FixError, category, invokeOmp } from './fixes.ts'
import type { Trial } from './judge.ts'

export type Input = { path: string; source: string; expected: string }
export type Task = { id: string; prompt: string; files: Input[]; facts: string; revision: string }
export const safeText = (s: string) =>
  !s.includes('\0') &&
  !s.includes('\ufffd') &&
  !/(\[redacted\]|-----BEGIN .*PRIVATE KEY|(?:password|passwd|secret|token|authorization|api[_-]?key|access[_-]?token)\s*[:=]|Bearer\s+[\w.-]{8,}|sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|AKIA[A-Z0-9]{16}|github_pat_[a-z0-9_]{10,}|xox[baprs]-[a-z0-9-]{10,}|eyJ[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}\.)/i.test(
    s,
  )
async function plain(path: string, limit: number) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit || (await realpath(path)) !== path)
    throw new FixError('Replay requires small regular files without links.')
  return readFile(path)
}

export async function replayTask(lib: Library, id: string): Promise<Task> {
  const repo = lib.repo
  if (!repo || !id.startsWith('omp-'))
    throw new FixError('Select a local OMP session in a trusted project.')
  const file = [...lib.cache.values()].find(
    (f) => f.source.kind === 'omp' && f.rows.some((r) => r.id === id),
  )
  if (!file || file.bytes > 12 * 1024 * 1024)
    throw new FixError('The session is unavailable or too large for replay.')
  const stat = await lstat(file.file)
  if (!stat.isFile() || stat.size !== file.bytes || stat.mtimeMs !== file.modified)
    throw new FixError('Session still changing. Waiting for the next scan.')
  const record = await lib.lookup(id, true)
  if (!record || record.parent || record.skipped)
    throw new FixError('Replay needs a complete, top-level OMP session.')
  const prompts = record.events.filter((e) => e.type === 'user')
  const prompt = prompts[0]?.text
  if (prompts.length !== 1 || !prompt || prompt.length > 2000 || !safeText(prompt))
    throw new FixError(
      'Use a single, short text task without credentials, redactions or attachments.',
    )
  const rows = (await plain(file.file, 12 * 1024 * 1024))
    .toString('utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  const session = rows.find((row) => row.type === 'session')
  if (!session || typeof session.cwd !== 'string' || resolve(session.cwd) !== repo)
    throw new FixError('The task must run directly in the selected project root.')
  const messages = rows.filter((row) => row.type === 'message').map((row) => row.message ?? row)
  const user = messages.find((m) => m.role === 'user')
  const last = messages.at(-1)
  if (
    messages.filter((m) => m.role === 'user').length !== 1 ||
    !user ||
    (typeof user.content !== 'string' &&
      (!Array.isArray(user.content) ||
        user.content.some((c: { type: string }) => c.type !== 'text'))) ||
    last?.role !== 'assistant' ||
    last.stopReason !== 'stop'
  )
    throw new FixError('Waiting for a completed text-only OMP task.')

  const original =
    typeof user.content === 'string'
      ? user.content
      : user.content.map((part: { text: string }) => part.text).join('\n')
  if (original !== prompt) throw new FixError('Only complete, unmodified prompts can be replayed.')
  const dir = file.file.replace(/\.jsonl$/i, '')
  const history = join(dir, 'changes.jsonl')
  const bytes = await plain(history, 256 * 1024).catch(() => {
    throw new FixError('No replayable OMP file history for this session.')
  })
  const edits = bytes
    .toString('utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((s) => JSON.parse(s))
  const seen = new Map<string, Input>()
  for (const c of edits) {
    if (
      c.type !== 'change' ||
      !['edit', 'write'].includes(c.tool) ||
      typeof c.path !== 'string' ||
      !isAbsolute(c.path) ||
      !Array.isArray(c.edit)
    )
      throw new FixError('Unsupported OMP edit history.')
    const path = relative(repo, c.path).replaceAll('\\', '/')
    if (
      !path ||
      isAbsolute(path) ||
      path.split('/').some((p) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_ .-]*$/.test(p)) ||
      !/\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|css|html|vue|svelte|rb|swift|cpp|cs|c|h|txt|md)$/i.test(
        path,
      ) ||
      /(?:^|\/)(?:agents\.md|claude\.md|.*(?:secret|credential|password|private_key).*|node_modules)(?:\/|$)/i.test(
        path,
      )
    )
      throw new FixError('Only source and documentation edits inside this project can run.')
    let input = seen.get(path)
    if (!input) {
      if (seen.size >= 4 || typeof c.base !== 'string' || !/^u-[a-z0-9]{1,64}$/.test(c.base))
        throw new FixError('Replay requires saved starting files for one to four edits.')
      const source = gunzipSync(await plain(join(dir, 'blobs', c.base), 32000), {
        maxOutputLength: 16000,
      }).toString('utf8')
      if (!safeText(source)) throw new FixError('Sensitive or binary file skipped.')
      input = { path, source, expected: source }
      seen.set(path, input)
    } else if (c.base) throw new FixError('The task has more than one starting point.')
    const lines = input.expected.split('\n')
    for (const item of c.edit) {
      if (!Array.isArray(item) || item.length !== 3) throw new FixError('Incomplete edit history.')
      const [at, n, add] = item
      if (
        !Number.isInteger(at) ||
        at < 0 ||
        !Number.isInteger(n) ||
        n < 0 ||
        at + n > lines.length ||
        !Array.isArray(add) ||
        add.length > 16000 ||
        add.some((x) => typeof x !== 'string')
      )
        throw new FixError('Invalid edit history.')
      lines.splice(at, n, ...add)
    }
    input.expected = lines.join('\n')
    if (input.expected.length > 16000) throw new FixError('Edit is too large to replay.')
  }
  const files = [...seen.values()]
  if (!files.length) throw new FixError('No recorded edits to verify.')
  for (const input of files) {
    if (
      input.source === input.expected ||
      !safeText(input.expected) ||
      input.expected !== (await plain(join(repo, input.path), 16000)).toString('utf8')
    )
      throw new FixError(
        'The recorded edit is no longer the current result or is unsuitable for replay.',
      )
  }
  const revision = String(stat.mtimeMs)
  if (files.reduce((sum, f) => sum + f.source.length + f.expected.length, 0) > 30000)
    throw new FixError('This change is too large for bounded replay.')
  const tools = record.events.filter((e) => e.type === 'tool')
  const facts = JSON.stringify({
    calls: tools.length,
    repeated: tools.filter((t) => t.repeat).length,
    failed: tools.filter((t) => t.error).length,
    recent: tools
      .slice(-40)
      .map((t) => [category(t.name), Math.round(t.ms ?? 0), !!t.repeat, !!t.error]),
  })
  return { id, prompt, files, facts, revision }
}
export function parseReply(data: string, ms: number) {
  const rows = data
    .split(/\r?\n/)
    .filter((s) => s.startsWith('{'))
    .map((s) => JSON.parse(s))
  const messages = rows
    .filter((r) => r.type === 'message_end' && r.message?.role === 'assistant')
    .map((r) => r.message)
  const m = messages.at(-1)
  if (
    !m ||
    messages.slice(0, -1).some((r) => r.stopReason !== 'error') ||
    m.stopReason !== 'stop' ||
    !Array.isArray(m.content) ||
    m.content.some((c: { type: string }) => c.type === 'toolCall') ||
    !rows.some((r) => r.type === 'agent_end')
  )
    throw new FixError('OMP did not finish a single verified turn.')
  const raw = m.content
    .filter((c: { type: string }) => c.type === 'text')
    .map((c: { text: string }) => c.text)
    .join('')
    .trim()
  const model =
    typeof m.model === 'string' && m.provider && !m.model.startsWith(m.provider + '/')
      ? m.provider + '/' + m.model
      : m.model
  if (
    typeof model !== 'string' ||
    !/^[a-z0-9][a-z0-9._:/-]{0,179}$/i.test(model) ||
    !Number.isSafeInteger(m.usage?.totalTokens) ||
    m.usage.totalTokens <= 0
  )
    throw new FixError('No verifiable model or token count.')
  const trial: Trial = {
    ms,
    tokens: messages.reduce((v, r) => v + (r.usage?.totalTokens ?? 0), 0),
    cost:
      m.usage?.cost?.total == null
        ? null
        : messages.reduce((v, r) => v + (r.usage?.cost?.total ?? 0), 0),
    errors: messages.length - 1,
    model,
    passed: false,
  }
  return { raw, trial }
}
export async function agentTurn(prompt: string, signal: AbortSignal, model?: string) {
  const start = performance.now()
  const output = await invokeOmp(prompt, signal, true, model)
  return parseReply(output, Math.max(1, Math.round(performance.now() - start)))
}
