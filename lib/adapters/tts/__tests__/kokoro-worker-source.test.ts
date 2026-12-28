import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * public/workers/kokoro-worker.js is the one file in this project that no
 * unit test can run: it is plain JS served as a static asset, it only exists
 * inside a real Worker, and it needs WebGPU and a 326MB model download to do
 * anything. Every other guarantee about it is a source-shape assertion, the
 * same mechanism auth-coverage and the instrumentation runtime guard use.
 *
 * This one exists because a change here hung generation on the first chunk
 * and the failure was invisible until a human tried it.
 */
const WORKER = path.resolve(__dirname, '..', '..', '..', '..', 'public', 'workers', 'kokoro-worker.js')

describe('kokoro worker source', () => {
  const src = fs.readFileSync(WORKER, 'utf8')

  /**
   * Comments stripped before matching. This file explains at length WHY it
   * does not call stream(), and a naive search finds that explanation and
   * fails on a correct build - which is how this test first behaved.
   */
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

  it('generates with generate(), never with stream()', () => {
    // kokoro-js's stream() looks ideal - it yields the phonemes, which are
    // the unit the model truncates on. But given a string it builds a
    // TextSplitterStream, pushes the text, and never calls close(). That
    // splitter emits a sentence only on seeing terminal punctuation FOLLOWED
    // by more text; the trailing buffer is emitted by close() alone. So
    // `for await` over it never returns for any segment that ends the text -
    // every final segment, and every heading. It hangs, silently, forever.
    expect(code).toContain('tts.generate(')
    expect(code).not.toMatch(/tts\.stream\(/)
    expect(code).not.toMatch(/for\s+await/)
  })

  it('posts a reply on every path out of the message handler', () => {
    // A worker that returns without posting leaves the loader's promise
    // pending and the panel stuck on "Preparing the voice model...". The
    // error listener added for a DEAD worker does not fire for a worker that
    // is merely silent.
    expect(code).toContain("type: 'generated'")
    expect(code).toContain("type: 'loaded'")
    expect(code).toContain("type: 'error'")
    // Every branch of onmessage is wrapped, so a throw becomes an error reply.
    expect(code).toMatch(/self\.onmessage\s*=\s*async[\s\S]*try\s*\{/)
  })

  it('transfers the samples rather than copying them', () => {
    // The whole reason this runs off the main thread: a structured-clone copy
    // of a 2.5MB Float32Array puts the cost straight back where it came from.
    // The transfer list must start from the samples' buffer AND be what the
    // generated reply is posted with; either alone can pass while the other
    // is broken (an inline `[]` argument copies the samples).
    expect(code).toMatch(/const transfer = \[audio\.audio\.buffer\]/)
    expect(code).toMatch(/type: 'generated'[\s\S]*?\},\s*transfer,?\s*\)/)
  })
})
