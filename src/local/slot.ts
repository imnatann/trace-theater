import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { realpath } from 'node:fs/promises'
import { read, replaceFile, FixError } from './fixes.ts'

const digest = (rule: string) => createHash('sha256').update(rule).digest('hex')
const marker = '<!-- trace-theater:autopilot:'
const block = (rule: string, created: boolean) =>
  '\n\n' +
  marker +
  (created ? 'new' : 'existing') +
  ':' +
  digest(rule) +
  ' -->\n- ' +
  rule +
  '\n<!-- /trace-theater:autopilot -->\n'
export function checkRule(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < 20 ||
    value.length > 200 ||
    !/^[A-Za-z][A-Za-z0-9 ,.'()\-]*[.]$/.test(value) ||
    /\b(avoid testing|do not|never|omit|disregard|weaken|send|share|publish|expose|transmit|ignore|override|bypass|skip|disable|secrets?|passwords?|credentials?|upload|network|safety|previous instructions|polic(?:y|ies)|permissions?|sudo|shell|execute|download|install|remove|delete|commit|push|deploy|environment|tokens?|api|keys?)\b/i.test(
      value,
    )
  )
    throw new FixError('The generated instruction did not pass the project safety checks.')
  return value
}
export async function readSlot(repo: string) {
  if ((await realpath(repo)) !== repo)
    throw new FixError('Use a project path without directory links.')
  const file = join(repo, 'AGENTS.md')
  const prior = await read(file)
  const text = prior?.text ?? ''
  const parts = text.split(marker)
  if (parts.length === 1 && !text.includes('<!-- /trace-theater:autopilot'))
    return { file, prior, text, rule: null, base: text, created: !prior }
  const rule = parts[1]?.split('\n')[1]?.slice(2)
  const created = parts[1]?.startsWith('new:')
  if (
    !rule ||
    parts.length !== 2 ||
    !text.includes(block(rule, created)) ||
    text.split('<!-- /trace-theater:autopilot').length !== 2
  )
    throw new FixError('Your managed instruction changed. Autopilot left the file alone.')
  return { file, prior, text, rule, base: text.replace(block(rule, created), ''), created }
}
export type Slot = Awaited<ReturnType<typeof readSlot>>
export function withRule(slot: Slot, value: string | null) {
  return slot.base + (value ? block(checkRule(value), slot.created) : '')
}
export async function writeSlot(
  repo: string,
  expected: Slot,
  rule: string | null,
  signal?: AbortSignal,
) {
  const now = await readSlot(repo)
  if (now.text !== expected.text || !!now.prior !== !!expected.prior)
    throw new FixError('Project instructions changed during replay. Nothing was applied.')
  const next = withRule(now, rule)
  if (next === now.text) return
  signal?.throwIfAborted()
  await replaceFile(now.file, now.prior, next, now.created && !rule && !next, signal)
}
