import { execFile } from 'node:child_process'
import {
  mkdtemp,
  rm,
  realpath,
  lstat,
  readFile,
  writeFile,
  rename,
  unlink,
  access,
} from 'node:fs/promises'
import { basename, join, delimiter, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { Library } from './library.ts'
import { summarizeSession } from '../studio/aggregate.ts'
import {
  choices,
  rules,
  target,
  type Target,
  type Rule,
  type Applied,
  type Decision,
  type Kind,
} from '../studio/fixes.ts'
import type { Recording } from '../studio/data.ts'

export class FixError extends Error {}
const files: Target[] = ['AGENTS.md', 'CLAUDE.md']
const keys = Object.keys(rules) as Rule[]
const message = 'The instructions changed. Refresh and try again.'
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

export async function read(file: string) {
  try {
    const stat = await lstat(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
      throw new FixError('This file is linked, too large or not a regular file. No change made.')
    const bytes = await readFile(file)
    const text = bytes.toString('utf8')
    if (text.includes('\0') || !Buffer.from(text).equals(bytes))
      throw new FixError('Only UTF-8 instruction files can be updated.')
    return { text, mode: stat.mode }
  } catch (e) {
    if (isMissing(e)) return undefined
    throw e
  }
}

const block = (rule: Rule, created: boolean) =>
  '\n\n<!-- trace-theater:' +
  rule +
  (created ? ':new' : '') +
  ' -->\n- ' +
  rules[rule] +
  '\n<!-- /trace-theater -->\n'
function has(text: string, rule: Rule) {
  return text.includes(block(rule, false)) || text.includes(block(rule, true))
}
async function update(file: string, rule: Rule, undo: boolean, expected?: string) {
  const before = await read(file)
  const orig = before?.text ?? ''
  if (!undo && orig !== expected) throw new FixError(message)
  const create = orig.includes(block(rule, true))
  const marker = block(rule, undo ? create : !before)
  if (undo && !has(orig, rule))
    throw new FixError('The managed rule is missing or has been edited. Your changes were kept.')
  if (!undo && (has(orig, rule) || orig.includes(rules[rule])))
    throw new FixError('This instruction already exists.')
  let text = undo ? orig.replace(marker, '') : orig + marker
  if (undo && create) {
    const next = keys.find((k) => text.includes(block(k, false)))
    if (next) text = text.replace(block(next, false), block(next, true))
  }
  return replaceFile(file, before, text, undo && create && !text)
}
export async function replaceFile(
  file: string,
  before: Awaited<ReturnType<typeof read>>,
  text: string,
  remove = false,
  signal?: AbortSignal,
) {
  if (Buffer.byteLength(text) > 1024 * 1024)
    throw new FixError('Instruction file exceeds the size limit.')
  signal?.throwIfAborted()
  if (!before) return writeFile(file, text, { flag: 'wx', mode: 0o600 })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, text, { flag: 'wx', mode: before.mode & 0o777 })
    if ((await read(file))?.text !== before.text) throw new FixError(message)
    signal?.throwIfAborted()
    if (remove && !text) return await unlink(file)
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

async function executable() {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, process.platform === 'win32' ? 'omp.exe' : 'omp')
    try {
      await access(path, 1)
      return path
    } catch {
      continue
    }
  }
}
export async function runOmp(prompt: string) {
  return invokeOmp(prompt)
}
export async function invokeOmp(
  prompt: string,
  signal?: AbortSignal,
  events = false,
  model?: string,
) {
  const exe = await executable()
  if (!exe) throw new FixError('Install OMP and sign in, then restart Trace Theater.')
  const cwd = await mkdtemp(join(tmpdir(), 'tt-analysis-'))
  try {
    return await new Promise<string>((ok, bad) => {
      const child = execFile(
        exe,
        [
          '-p',
          ...(model ? ['--model', model] : []),
          ...(events ? ['--mode', 'json'] : []),
          '--no-tools',
          '--no-session',
          '--no-context-files',
          '--no-rules',
          '--no-skills',
          '--no-title',
          '--offline',
          '--max-time',
          events ? '100s' : '60s',
          '--max-cost',
          '0.25',
        ],
        {
          cwd,
          windowsHide: true,
          signal,
          timeout: events ? 115000 : 75000,
          maxBuffer: events ? 8388608 : 65536,
          encoding: 'utf8',
        },
        (error, out) => {
          if (error)
            bad(
              new FixError(
                'OMP could not finish. Check your sign-in, model and spend limit, then retry. No change made.',
              ),
            )
          else ok(out)
        },
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(prompt)
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

export function category(name: string) {
  if (/^(read|grep|search|find|list|ls|glob|read_file|file_search)$/i.test(name)) return 'lookup'
  if (/^(test|tests|test_runner|run_tests|pytest)$/i.test(name)) return 'test'
  if (/^(edit|write|patch|apply_patch|write_file)$/i.test(name)) return 'edit'
  if (/^(wait|poll|sleep|status|wait_agent)$/i.test(name)) return 'wait'
  return 'unknown'
}
export function evidence(record: Recording, kind: Kind, subject: string, allowed: Rule[]) {
  const s = summarizeSession(record)
  const selected = s.tools.find((t) => t.name === subject)
  const tools = record.events.filter((e) => e.type === 'tool')
  const facts = {
    issue: kind,
    category: category(subject),
    calls: selected?.calls ?? s.calls,
    errors: selected?.errors ?? s.errors,
    repeats: selected?.repeats ?? s.repeats,
    toolMs: selected?.ms,
    measuredMs: selected?.measured,
    input: s.input,
    background: s.backgroundTokens,
    partial: s.partial,
    recentTools: tools
      .slice(-40)
      .map((e) => [
        category(e.name),
        e.name === subject,
        Math.round(e.ms ?? 0),
        !!e.repeat,
        !!e.error,
      ]),
  }
  return [
    'Review one coding agent run. Pick one listed project instruction ONLY if evidence supports it. Otherwise choose skip. No tools. Never infer that data was unchanged, retries were unnecessary or that time will be saved. Unknown tools cannot be assumed to be tests or reads. Skip background automation the agent cannot control.',
    'Output only JSON {"rule":"skip","reason":"one short sentence in plain English explaining your decision using a number"}. Replace skip with an allowed ID if justified. Distinguish observations from guesses. You cannot tell whether the agent inspected inputs or why a tool failed.',
    'Recent tools are [category, selected, durationMs, repeatedInputs, failed].',
    JSON.stringify(facts),
    ...allowed.map((k) => k + ' = ' + rules[k]),
  ].join('\n')
}
export function decision(output: string, allowed: Rule[]): Decision {
  try {
    const result = JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
    if (
      (result.rule === 'skip' || allowed.includes(result.rule)) &&
      typeof result.reason === 'string' &&
      result.reason.trim() &&
      result.reason.length <= 500
    )
      return { rule: result.rule, reason: result.reason.trim() }
  } catch {
    /* No free-form output may become an instruction. */
  }
  throw new FixError('OMP did not return a valid decision. No change made.')
}
export function fixes(lib: Library, run = runOmp) {
  let busy = false
  async function status() {
    const active: Applied[] = []
    if (lib.repo)
      for (const file of files) {
        const text = (await read(join(lib.repo, file)).catch(() => undefined))?.text ?? ''
        for (const rule of keys) if (has(text, rule)) active.push({ file, rule })
      }
    return {
      project: lib.repo ? basename(lib.repo) : undefined,
      active,
      available: !!(await executable()),
    }
  }
  async function change(body: Record<string, unknown>) {
    if (!lib.repo)
      throw new FixError('Start with --repo . inside your project to allow agent fixes.')
    if (busy) throw new FixError('Another fix is in progress.')
    busy = true
    try {
      const repo = await realpath(lib.repo)
      if (repo !== lib.repo && repo.toLowerCase() !== lib.repo.toLowerCase())
        throw new FixError('Restart using the real project folder, without links.')
      const { action, rule, file, id, kind, subject } = body as {
        action: string
        rule: Rule
        file: Target
        id: string
        kind: Kind
        subject: string
      }
      if (!files.includes(file)) throw new FixError('Unknown target.')
      const path = join(repo, file)
      if (action === 'undo' && keys.includes(rule)) {
        await update(path, rule, true)
        return { state: await status() }
      }
      if (
        action !== 'apply' ||
        typeof id !== 'string' ||
        (!id.startsWith('omp-') && !id.startsWith('claude-') && !id.startsWith('codex-')) ||
        !['latency', 'repeats', 'failures', 'context', 'overhead'].includes(kind) ||
        typeof subject !== 'string'
      )
        throw new FixError('Select a local coding session.')
      const record = await lib.lookup(id, false)
      if (!record) throw new FixError('Session unavailable. Refresh the index.')
      const s = summarizeSession(record)
      const t = s.tools.find((b) => b.name === subject)
      const valid = {
        latency: t?.ms,
        repeats: subject ? t?.repeats : s.repeats,
        failures: subject ? t?.errors : s.errors,
        context: s.input,
        overhead: s.overhead.find((b) => b.name === subject)?.tokens,
      }
      if (!valid[kind] || target(s) !== file || body.ended !== s.ended || body.calls !== s.calls)
        throw new FixError('This finding changed. Refresh the session first.')
      const before = (await read(path))?.text ?? ''
      const allowed = choices(kind, subject)
      const result = decision(await run(evidence(record, kind, subject, allowed)), allowed)
      if (result.rule !== 'skip') {
        const latest = await lib.lookup(id, false)
        if (!latest || JSON.stringify(summarizeSession(latest)) !== JSON.stringify(s))
          throw new FixError('The session changed during analysis. Refresh and retry.')
        if ((await realpath(lib.repo)) !== repo) throw new FixError(message)
        await update(path, result.rule, false, before)
      }
      return { state: await status(), result }
    } finally {
      busy = false
    }
  }
  return { change, status }
}
