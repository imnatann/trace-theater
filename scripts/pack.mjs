// Build a portable CLI with a self-contained snapshot of the web app.
import { build } from 'esbuild'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'

const files = await readdir('dist', { recursive: true, withFileTypes: true })
const assets = {}
for (const f of files) {
  if (!f.isFile()) continue
  const path = f.parentPath.replaceAll('\\', '/') + '/' + f.name
  assets[path.slice('dist'.length)] = await readFile(path, 'base64')
}
if (!assets['/index.html']) throw Error('Missing site. Run npm run build first.')
const source =
  "import {start} from './src/local/server.ts';await start(" +
  JSON.stringify(assets) +
  ',process.argv.slice(2))'
await mkdir('release', { recursive: true })
await build({
  stdin: { contents: source, resolveDir: process.cwd() },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'release/trace-theater.mjs',
  banner: { js: '#!/usr/bin/env node' },
})
