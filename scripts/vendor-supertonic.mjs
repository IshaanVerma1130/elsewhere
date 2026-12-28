#!/usr/bin/env node
/**
 * Builds the Supertonic speech worker into public/vendor/supertonic/
 * (gitignored, like public/vendor/piper/), or into the directory given as the
 * first argument. Runs beside vendor:kokoro and vendor:piper.
 *
 * ONNX Runtime is NOT bundled: the worker imports the copy vendor-kokoro.mjs
 * puts in public/vendor/kokoro/ by URL at run time, which already carries the
 * WebGPU provider and sits beside its .wasm.
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

const root = process.cwd()
const dest = path.resolve(process.argv[2] ?? path.join(root, 'public', 'vendor', 'supertonic'))
await mkdir(dest, { recursive: true })

await build({
  entryPoints: [path.join(root, 'lib', 'adapters', 'tts', 'supertonic-worker-entry.ts')],
  outfile: path.join(dest, 'supertonic-worker.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  logLevel: 'warning',
})

console.log(`vendor-supertonic: wrote ${dest}`)
