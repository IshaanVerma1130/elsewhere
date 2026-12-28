#!/usr/bin/env node
/**
 * Builds the Piper speech worker into public/vendor/piper/ (gitignored, like
 * public/vendor/kokoro/), or into the directory given as the first argument.
 *
 * Runs beside vendor:kokoro in predev, prebuild, prebuild:verify and
 * pretest.
 *
 * The worker is bundled from TypeScript (lib/adapters/tts/piper-worker-entry.ts)
 * so it is typed and shares piper-engine.ts with the tests. 'onnxruntime-web'
 * is aliased to its processor-only build. The .wasm it fetches at run time is
 * NOT copied here: vendor-kokoro.mjs already copies the same file from the
 * same node_modules/onnxruntime-web into public/vendor/kokoro/, and the
 * worker points `wasmPaths` there, so one 11MB copy serves both engines. The
 * eSpeak NG phonemizer is the `phonemizer` package kokoro-js already depends
 * on, inlined into the bundle (1.3MB), so no second copy of espeak-ng ships.
 */
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

const root = process.cwd()
const dest = path.resolve(process.argv[2] ?? path.join(root, 'public', 'vendor', 'piper'))
await mkdir(dest, { recursive: true })

// phonemizer gunzips its eSpeak data with `for await (const c of stream)`.
// Safari does not make ReadableStream async-iterable, so the worker died
// there with "undefined is not a function" before any voice could load.
// Rewritten to a reader loop, which every browser has.
const streamIterationForSafari = {
  name: 'stream-iteration-for-safari',
  setup(b) {
    b.onLoad({ filter: /phonemizer[\\/]dist[\\/]phonemizer\.js$/ }, async ({ path: file }) => {
      const source = await readFile(file, 'utf8')
      const pattern = /for await\s*\(\s*(?:const|let)\s+(\w+)\s+of\s+(\w+)\s*\)\s*(\w+)\.push\(\s*\1\s*\)/
      if (!pattern.test(source)) throw new Error('vendor-piper: phonemizer no longer has the stream loop to patch; check Safari support')
      return {
        contents: source.replace(
          pattern,
          (_, item, stream, sink) =>
            `for(const r=${stream}.getReader();;){const{done:d,value:${item}}=await r.read();if(d)break;${sink}.push(${item})}`,
        ),
        loader: 'js',
      }
    })
  },
}

await build({
  plugins: [streamIterationForSafari],
  entryPoints: [path.join(root, 'lib', 'adapters', 'tts', 'piper-worker-entry.ts')],
  outfile: path.join(dest, 'piper-worker.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' },
  // espeak-ng's Emscripten loader imports node:module on a branch only Node takes.
  external: ['module'],
  logLevel: 'warning',
})

// The all-languages eSpeak NG build (GPL-3.0-or-later), fetched by the worker
// beside itself when a voice in a language other than English is loaded.
await copyFile(path.join(root, 'node_modules', 'espeak-ng', 'dist', 'espeak-ng.wasm'), path.join(dest, 'espeak-ng.wasm'))

console.log(`vendor-piper: wrote ${dest}`)
