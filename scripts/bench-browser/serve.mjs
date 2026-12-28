#!/usr/bin/env node
/**
 * Static server for public/ with the app's cross-origin-isolation headers,
 * for the benchmark page. A separate port because the Next dev server only
 * learns about new files in public/ when it restarts. Serves files only; it
 * is not the app.
 *
 *     BENCH_OUT=dir node scripts/bench-browser/serve.mjs [port]     # default 8765
 */
import { createReadStream, createWriteStream, mkdirSync, statSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = path.resolve('public')
const port = Number(process.argv[2] ?? 8765)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.onnx': 'application/octet-stream' }

const outDir = path.resolve(process.env.BENCH_OUT ?? 'bench-results')
mkdirSync(outDir, { recursive: true })

http.createServer((req, res) => {
  // The page posts its results here (POST /__save/<name>) instead of downloading a file.
  // <name> may name a subfolder (audio/0.mp3), but never leave BENCH_OUT.
  if (req.method === 'POST' && req.url.startsWith('/__save/')) {
    const name = decodeURIComponent(req.url.slice(8))
    const out0 = path.join(outDir, path.normalize(name))
    if (!out0.startsWith(outDir + path.sep)) return void res.writeHead(400).end()
    mkdirSync(path.dirname(out0), { recursive: true })
    const out = createWriteStream(out0)
    req.pipe(out)
    out.on('finish', () => res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('ok'))
    return
  }
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!file.startsWith(root)) return void res.writeHead(403).end()
  let st
  try { st = statSync(file) } catch { return void res.writeHead(404).end() }
  if (!st.isFile()) return void res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  })
  createReadStream(file).pipe(res)
}).listen(port, () => console.log(`serving ${root} on http://localhost:${port}`))
