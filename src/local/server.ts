import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { defaults, Library, type Source } from './library.ts'
import { fixes, FixError } from './fixes.ts'
import { pilot } from './pilot.ts'

type Assets = Record<string, string> // URL pathname to base64
const content: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  svg: 'image/svg+xml',
  json: 'application/json',
  woff2: 'font/woff2',
  txt: 'text/plain',
}

export async function serve(
  assets: Assets,
  library: Library,
  port = 0,
  agent = fixes(library),
  auto = pilot(library),
) {
  const token = randomBytes(24).toString('hex')
  let manual = false
  let host = ''
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    )
    const fail = (status: number) => {
      res.writeHead(status)
      res.end()
    }
    if (
      !host ||
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return fail(403)
    const write =
      req.method === 'POST' && (req.url === '/api/fixes' || req.url === '/api/autopilot')
    if (req.method !== 'GET' && !write) return fail(405)
    try {
      const url = new URL(req.url!, 'http://' + host)
      if (url.pathname.startsWith('/api/')) {
        if (req.headers['x-trace-theater'] !== token) return fail(403)
        res.setHeader('Content-Type', 'application/json')
        if (url.pathname === '/api/fixes' || url.pathname === '/api/autopilot') {
          const autonomous = url.pathname === '/api/autopilot'
          if (!write) {
            res.end(JSON.stringify(autonomous ? await auto.status() : await agent.status()))
            return
          }
          if (
            req.headers.origin !== 'http://' + host ||
            req.headers['content-type'] !== 'application/json'
          )
            return fail(403)
          let raw = ''
          req.setEncoding('utf8')
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 4096) return fail(413)
          }
          try {
            const body = JSON.parse(raw)
            if (!body || typeof body !== 'object') return fail(400)
            if (manual || (!autonomous && auto.busy()))
              throw new FixError('Stop the active agent loop before changing project instructions.')
            if (autonomous) res.end(JSON.stringify(await auto.change(body)))
            else {
              manual = true
              try {
                res.end(JSON.stringify(await agent.change(body)))
              } finally {
                manual = false
              }
            }
          } catch (err) {
            res.statusCode = 400
            res.end(
              JSON.stringify({
                error:
                  err instanceof FixError
                    ? err.message
                    : 'Could not update the project. Check folder permissions and refresh.',
              }),
            )
          }
          return
        }
        if (url.pathname === '/api/index') {
          if (url.searchParams.has('refresh')) void library.scan().catch(() => {})
          if (
            url.searchParams.get('version') === String(library.state.version) &&
            !library.state.scanning
          )
            return fail(204)
          res.end(JSON.stringify(library.state))
          return
        }
        if (url.pathname === '/api/session') {
          const item = await library.lookup(
            url.searchParams.get('id') ?? '',
            url.searchParams.get('chat') === '1',
          )
          if (!item) return fail(404)
          res.end(JSON.stringify(item))
          return
        }
        return fail(404)
      }
      const path = url.pathname === '/' ? '/index.html' : url.pathname
      if (!Object.hasOwn(assets, path)) return fail(404)
      const buffer = Buffer.from(assets[path], 'base64')
      res.setHeader('Content-Type', content[path.split('.').pop()!] || 'application/octet-stream')
      res.end(
        path === '/index.html'
          ? buffer
              .toString()
              .replace('<head>', '<head><meta name="tt-local" content="' + token + '">')
          : buffer,
      )
    } catch {
      fail(500)
    }
  })
  await new Promise<void>((ok, bad) => {
    server.once('error', bad)
    server.listen(port, '127.0.0.1', ok)
  })
  const address = server.address()
  if (typeof address === 'string' || !address) throw Error('Server unavailable')
  host = '127.0.0.1:' + address.port
  const timer = setInterval(auto.tick, 5000)
  timer.unref()
  server.once('close', () => {
    clearInterval(timer)
    auto.stop()
  })
  return { server, url: 'http://' + host + '/' }
}

export async function start(assets: Assets, args: string[]) {
  const sources: Source[] = []
  const standard = defaults()
  let repo: string | undefined
  let port = 0
  if (args.includes('--help')) {
    console.log(
      'Trace Theater 0.5.1 · node trace-theater.mjs [--omp] [--claude] [--codex] [--traces DIR] [--repo DIR] [--port N]\nDefaults to OMP only. Specify multiple sources to combine them. Use --repo . in a trusted project to enable guided fixes and opt-in OMP Autopilot. Repository filter uses the recorded working directory. Explicit trace directories are independent of this filter.',
    )
    return
  }
  for (let i = 0; i < args.length; i++) {
    const option = args[i]
    const next = () => {
      const v = args[++i]
      if (!v || v.startsWith('--')) throw Error('Expected value for ' + option)
      return v
    }
    if (['--omp', '--codex', '--claude'].includes(option)) sources.push(standard[option.slice(2)])
    else if (option === '--traces') sources.push({ kind: 'traces', directory: resolve(next()) })
    else if (option === '--repo') repo = resolve(next())
    else if (option === '--port') {
      port = Number(next())
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port')
    } else throw Error('Unknown option. Use --help.')
  }
  if (!sources.length) sources.push(standard.omp)
  const lib = new Library(sources, repo)
  const { url } = await serve(assets, lib, port)
  console.log('Trace Theater · ' + url + '   Local only · Ctrl+C to stop')
  const scan = () => lib.scan().catch(() => console.error('Scan failed. Check source permissions.'))
  void scan()
  setInterval(scan, 60000).unref()
}
