#!/usr/bin/env node
/**
 * Builds the Kokoro browser bundle from vendor/kokoro-js/src and copies the
 * ONNX runtime assets it needs into public/vendor/kokoro/, so the app can
 * serve them from its own origin.
 *
 * Why build from vendored source rather than copy the published
 * dist/kokoro.web.js: that bundle discards the timestamped model's
 * `durations` output, which read-along timing is built from, and it is
 * minified, so there is nothing to patch. vendor/kokoro-js/README.md lists
 * what differs from upstream.
 *
 * Why vendor at all instead of letting Next bundle it: kokoro-js's package
 * `exports` map declares only "node" and "default", both pointing at the Node
 * build, so a bundler resolving for the browser ships the Node build - which
 * loads voice data through `fs/promises` and dies with `undefined is not a
 * function`. Bundling here, with platform 'browser', avoids that: the node
 * builtins voices.js imports become empty modules, so it takes its fetch()
 * path.
 *
 * The output is ESM, and that matters: an ES module keeps `import.meta.url`,
 * which the bundled transformers.js and the `wasmPaths` line in kokoro.js
 * resolve the ONNX runtime files from. Loaded as a plain module from our own
 * origin, `import.meta.url` is the real served URL, so those files resolve to
 * the ones sitting beside it. (Forced through webpack it was lost, and the
 * library silently fell back to a jsdelivr URL pinned to a transformers
 * version that is not the one installed here.) No CDN, so it still works
 * offline and on the self-hosted Pi.
 *
 * onnxruntime-web is pinned to the exact build @huggingface/transformers
 * 3.8.1 pins (package.json has no comments): the .wasm copied below must
 * match the ORT JS the bundle compiled in, so bump the two together.
 */
import { mkdir, copyFile, stat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = process.cwd()
const dest = path.join(root, 'public', 'vendor', 'kokoro')

/** Each entry is [source file, and it must land beside the bundle]. */
const FILES = [
  // onnxruntime-web's runtime pair. The bundle inlines the ORT loader but
  // not these: it fetches them at run time, relative to its own URL.
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.mjs'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.wasm'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.mjs'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.wasm'],
  ['node_modules/onnxruntime-web/dist/ort.bundle.min.mjs', 'ort.bundle.min.mjs'],
]

async function newer(src, out) {
  try {
    const [a, b] = await Promise.all([stat(src), stat(out)])
    return a.mtimeMs > b.mtimeMs
  } catch {
    return true
  }
}

/**
 * Resolves node-only module ids to an empty module. Marking them external
 * would leave a bare import in the output, which a browser cannot resolve.
 * The stubbed ids are logged so a new one appearing is noticed.
 */
function emptyNodeBuiltins(ids, stubbed) {
  return {
    name: 'empty-node-builtins',
    setup(b) {
      const filter = new RegExp(`^(?:${ids.map((id) => id.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})$`)
      b.onResolve({ filter }, (args) => {
        stubbed.add(args.path)
        return { path: args.path, namespace: 'empty-node-builtin' }
      })
      b.onLoad({ filter: /.*/, namespace: 'empty-node-builtin' }, () => ({
        contents: 'export default {}',
        loader: 'js',
      }))
    },
  }
}

async function newestIn(dir) {
  let newest = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) newest = Math.max(newest, await newestIn(full))
    else newest = Math.max(newest, (await stat(full)).mtimeMs)
  }
  return newest
}

await mkdir(dest, { recursive: true })

const bundleSrcDir = path.join(root, 'vendor', 'kokoro-js', 'src')
const bundleOut = path.join(dest, 'kokoro.web.js')
let built = false
let bundleStale = true
try {
  const out = (await stat(bundleOut)).mtimeMs
  const inputs = Math.max(
    await newestIn(bundleSrcDir),
    (await stat(path.join(root, 'node_modules', '@huggingface', 'transformers', 'package.json'))).mtimeMs,
    (await stat(fileURLToPath(import.meta.url))).mtimeMs,
  )
  bundleStale = inputs > out
} catch {
  bundleStale = true
}
if (bundleStale) {
  const stubbed = new Set()
  await build({
    entryPoints: [path.join(bundleSrcDir, 'kokoro.js')],
    outfile: bundleOut,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    plugins: [
      emptyNodeBuiltins(
        ['fs/promises', 'path', 'fs', 'url', 'node:fs', 'node:path', 'node:url'],
        stubbed,
      ),
    ],
    logLevel: 'warning',
  })
  built = true
  console.log(`vendor-kokoro: stubbed as empty modules: ${[...stubbed].sort().join(', ') || '(none)'}`)
}

let copied = 0
for (const [src, name] of FILES) {
  const from = path.join(root, src)
  const to = path.join(dest, name)
  try {
    await stat(from)
  } catch {
    console.error(
      `vendor-kokoro: missing ${src}. Run \`npm install\` before building.`,
    )
    process.exit(1)
  }
  if (await newer(from, to)) {
    await copyFile(from, to)
    copied += 1
  }
}
console.log(
  copied === 0 && !built
    ? 'vendor-kokoro: public/vendor/kokoro is up to date'
    : `vendor-kokoro: ${built ? 'built kokoro.web.js, ' : ''}copied ${copied} file(s) into public/vendor/kokoro`,
)
