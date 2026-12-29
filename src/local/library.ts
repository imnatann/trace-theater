import { opendir, lstat, readFile } from 'node:fs/promises'
import { basename, join, relative, isAbsolute, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { parseOmp } from './omp.ts'
import { parseClaude, parseCodex } from './adapters.ts'
import { parseTraces } from '../parse.ts'
import { fromTrace } from '../studio/convert.ts'
import { summarizeSession } from '../studio/aggregate.ts'
import type { Recording, Summary, IndexData } from '../studio/data.ts'

export type Source = { kind: 'omp' | 'codex' | 'claude' | 'traces'; directory: string }
type Entry = { file: string; source: Source; bytes: number; modified: number }
type Cached = Entry & { rows: Summary[] }
const LIMIT = 96 * 1024 * 1024
const key = (source: Source, id: string) =>
  source.kind +
  '-' +
  createHash('sha256')
    .update(source.directory + '\0' + id)
    .digest('hex')
    .slice(0, 18)

export function defaults(): Record<string, Source> {
  return {
    omp: {
      kind: 'omp',
      directory: join(
        process.env.PI_CODING_AGENT_DIR || join(homedir(), '.omp', 'agent'),
        'sessions',
      ),
    },
    claude: {
      kind: 'claude',
      directory: join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'),
    },
    codex: {
      kind: 'codex',
      directory: join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions'),
    },
  }
}

async function discover(source: Source, dir: string, files: Entry[], depth = 0) {
  if (depth > 8) return
  const listing = await opendir(dir)
  for await (const item of listing) {
    if (item.isSymbolicLink() || item.name.startsWith('.') || item.name === 'node_modules') continue
    const file = join(dir, item.name)
    if (item.isDirectory()) {
      if (source.kind === 'omp' && depth >= 2) continue
      await discover(source, file, files, depth + 1).catch(() => {})
    } else if (
      item.isFile() &&
      (source.kind === 'traces' ? /\.jsonl?$/i : /\.jsonl$/i).test(item.name)
    ) {
      const info = await lstat(file).catch(() => null)
      if (info?.isFile()) files.push({ file, source, bytes: info.size, modified: info.mtimeMs })
    }
  }
}

function inRepo(lines: string[], repo: string) {
  // Use declared working directories, never folder-name guesses.
  for (const line of lines.slice(0, 40)) {
    try {
      const row = JSON.parse(line)
      const cwd = row.type === 'session_meta' ? row.payload?.cwd : row.cwd
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) continue
      const sub = relative(resolve(repo), cwd)
      return !isAbsolute(sub) && sub !== '..' && !sub.startsWith('..' + sep)
    } catch {
      continue
    }
  }
  return false
}

async function records(entry: Entry, repo?: string, reveal = false): Promise<Recording[]> {
  const info = await lstat(entry.file)
  if (!info.isFile() || info.size > LIMIT || !info.size) return []
  const raw = await readFile(entry.file, 'utf8')
  const source = entry.source
  if (source.kind === 'traces') {
    return parseTraces(raw).map((t) => {
      const record = fromTrace(t)
      const shift = entry.modified - record.started
      return {
        ...record,
        id: key(source, entry.file + '\0' + t.id),
        started: entry.modified,
        events: record.events.map((e) => ({ ...e, start: e.start + shift })),
      }
    })
  }
  const lines = raw.split(/\r?\n/)
  if (repo && !inRepo(lines, repo)) return []
  const adapter = { omp: parseOmp, claude: parseClaude, codex: parseCodex }[source.kind]
  const record = adapter(lines, reveal)
  if (!record || !record.events.some((e) => e.type !== 'user')) return []
  const parent = record.parent
    ?.replace(/\.jsonl$/, '')
    .split(/[/\\_]/)
    .pop()
  return [
    {
      ...record,
      repo: basename(record.repo.replaceAll('\\', '/')) || 'Unknown',
      harness:
        source.kind === 'omp' ? 'OMP' : source.kind === 'claude' ? 'Claude Code' : 'Codex CLI',
      id: key(source, source.kind === 'claude' ? entry.file : record.id),
      parent: parent ? key(source, parent) : undefined,
    },
  ]
}

// Cache summaries only. On drill-down re-read the single selected recording.
export class Library {
  cache = new Map<string, Cached>()
  state: IndexData = {
    sessions: [],
    total: 0,
    scanned: 0,
    skipped: 0,
    updated: 0,
    version: 0,
    scanning: false,
  }
  sources: Source[]
  repo?: string
  constructor(sources: Source[], repo?: string) {
    this.sources = sources
    this.repo = repo
  }
  async lookup(id: string, reveal: boolean) {
    const file = [...this.cache.values()].find((e) => e.rows.some((row) => row.id === id))
    if (file) return (await records(file, this.repo, reveal)).find((r) => r.id === id)
  }
  async scan() {
    if (this.state.scanning) return
    this.state.scanning = true
    try {
      const files: Entry[] = []
      let skipped = 0
      for (const source of this.sources) {
        try {
          await discover(source, source.directory, files)
        } catch {
          skipped++
        }
      }
      files.sort((a, b) => b.modified - a.modified)
      const keep = new Set(files.map((x) => x.file))
      for (const path of this.cache.keys()) if (!keep.has(path)) this.cache.delete(path)
      const sessions = new Map<string, Summary>()
      const initial = !this.state.updated
      let progress = 0
      const publish = (scanning: boolean) => {
        this.state = {
          total: files.length,
          scanned: progress,
          skipped,
          scanning,
          updated: Date.now(),
          version: this.state.version + 1,
          sessions: [...sessions.values()].sort((a, b) => b.started - a.started),
        }
      }
      for (const e of files) {
        let cached = this.cache.get(e.file)
        if (!cached || cached.modified !== e.modified || cached.bytes !== e.bytes) {
          let rows: Summary[] = []
          try {
            rows = (await records(e, this.repo)).map(summarizeSession)
          } catch {
            skipped++
            progress++
            continue
          }
          cached = { ...e, rows }
          this.cache.set(e.file, cached)
        }
        if (!cached.rows.length) skipped++
        for (const s of cached.rows) if (!sessions.has(s.id)) sessions.set(s.id, s)
        progress++
        if (initial && (progress === 40 || progress % 200 === 0)) publish(true)
      }
      publish(false)
    } finally {
      this.state.scanning = false
    }
  }
}
