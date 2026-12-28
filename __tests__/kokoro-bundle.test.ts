import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { KOKORO_BUNDLE_URL } from '@/lib/adapters/tts/kokoro'
import { KOKORO_WORKER_URL } from '@/lib/adapters/tts/kokoro-worker-loader'

/**
 * Kokoro is served from our own origin and imported as a plain ES module,
 * not bundled by Next. scripts/vendor-kokoro.mjs builds it with esbuild from
 * vendor/kokoro-js (patched to keep the model's durations) and copies the
 * ONNX runtime beside it. Letting Next bundle it is what broke generation
 * in the browser:
 *
 *   - kokoro-js's `exports` map has only "node" and "default", both pointing
 *     at the Node build, so a browser bundle got the Node build, which loads
 *     voice data via `fs/promises` -> `undefined is not a function`.
 *   - The browser bundle cannot be deep-imported (the exports map forbids the
 *     subpath), and pushing it through webpack breaks the `import.meta.url`
 *     its `new URL('<asset>', import.meta.url)` lookups depend on, so it falls
 *     back to a jsdelivr URL pinned to a transformers version we do not have.
 *
 * None of that is reachable by a unit test that injects a fake loader - which
 * every other Kokoro test does, which is why 491 tests stayed green while the
 * feature was broken. These tests pin the serving arrangement instead.
 */
const VENDOR_DIR = path.join(process.cwd(), 'public', 'vendor', 'kokoro')
const rel = (p: string) => path.join(VENDOR_DIR, p)

describe('kokoro browser bundle', () => {
  it('is loaded from our own origin, never a CDN', () => {
    expect(KOKORO_BUNDLE_URL.startsWith('/')).toBe(true)
    expect(KOKORO_BUNDLE_URL).not.toMatch(/^https?:/)
  })

  it('resolves to a file the app actually serves', () => {
    expect(KOKORO_BUNDLE_URL.startsWith('/vendor/')).toBe(true)
    expect(existsSync(path.join(process.cwd(), 'public', KOKORO_BUNDLE_URL.slice(1)))).toBe(true)
  })

  it('ships a worker file the app actually serves', () => {
    // Inference moved into this worker to stop ~1.5s main-thread freezes.
    // It is plain JS in public/ precisely so the bundler cannot rewrite the
    // bundle import, which means no compiler checks it - so pin it here.
    expect(KOKORO_WORKER_URL.startsWith('/')).toBe(true)
    expect(existsSync(path.join(process.cwd(), 'public', KOKORO_WORKER_URL.slice(1)))).toBe(true)
  })

  it('has the worker import the same vendored bundle, by URL', () => {
    const src = readFileSync(path.join(process.cwd(), 'public', KOKORO_WORKER_URL.slice(1)), 'utf8')
    expect(src).toContain(KOKORO_BUNDLE_URL)
    expect(src).not.toMatch(/https?:\/\/cdn/)
  })

  it('serves the browser build, which has no filesystem dependency', () => {
    const source = readFileSync(rel('kokoro.web.js'), 'utf8')
    expect(source).not.toContain('fs/promises')
    expect(source).toContain('KokoroTTS')
  })

  it('ships the ONNX runtime files the bundle fetches beside it', () => {
    // kokoro.web.js resolves these against its own URL at run time; if they
    // are missing it silently falls back to a CDN pinned to the wrong version.
    for (const asset of [
      'ort-wasm-simd-threaded.jsep.mjs',
      'ort-wasm-simd-threaded.jsep.wasm',
      'ort.bundle.min.mjs',
    ]) {
      expect(existsSync(rel(asset))).toBe(true)
    }
  })

  it('does not import kokoro-js as a bundled dependency anywhere in app code', () => {
    const provider = readFileSync(
      path.join(process.cwd(), 'lib/adapters/tts/kokoro.ts'),
      'utf8',
    )
    expect(provider).not.toMatch(/from ['"]kokoro-js['"]/)
    expect(provider).not.toMatch(/import\(\s*['"]kokoro-js['"]\s*\)/)
  })
})
