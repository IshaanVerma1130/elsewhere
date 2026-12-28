#!/usr/bin/env node
/**
 * Builds the in-browser TTS benchmark into public/bench/ (gitignored), which
 * the dev server on :3000 then serves at /bench/ with the app's own
 * cross-origin-isolation headers - so threaded WASM behaves as it does for a
 * reader. Needs `npm run vendor:piper` and the kokoro vendor step to have
 * run (the Piper worker and onnxruntime-web's .wasm come from public/vendor/).
 *
 *     SUPERTONIC_ASSETS=/path/to/supertonic-3 node scripts/bench-browser/build.mjs
 *
 * SUPERTONIC_ASSETS holds onnx/ and voice_styles/ from
 * huggingface.co/supertone-oss-archive/supertonic-3; it is symlinked in, not copied.
 */
import { copyFile, mkdir, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

const root = process.cwd()
const src = path.join(root, 'scripts', 'bench-browser')
const dest = path.join(root, 'public', 'bench')
const assets = process.env.SUPERTONIC_ASSETS
if (!assets) throw new Error('Set SUPERTONIC_ASSETS to the supertonic-3 download (onnx/, voice_styles/).')

await mkdir(dest, { recursive: true })
await build({
  entryPoints: {
    main: path.join(src, 'main.ts'),
    samples: path.join(src, 'samples.ts'),
    stress: path.join(src, 'stress.ts'),
    probe: path.join(src, 'probe.ts'),
    sample: path.join(src, 'sample.ts'),
    trading: path.join(src, 'trading.ts'),
  },
  outdir: dest,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'warning',
})
for (const f of ['index.html', 'samples.html', 'stress.html', 'probe.html', 'sample.html', 'trading.html', 'st-worker.js']) await copyFile(path.join(src, f), path.join(dest, f))
await rm(path.join(dest, 'assets'), { force: true, recursive: true })
await symlink(path.resolve(assets), path.join(dest, 'assets'))
console.log('built public/bench -> http://localhost:3000/bench/index.html')
