import { describe, it, expect } from 'vitest'
import { DownloadManager } from '@/lib/gutenberg/download-manager'

// The reason resume exists: a long file over a bad connection never
// finishes if every drop starts again from byte zero.

const BOOK = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 251))

/** A body that delivers `bytes`, then either ends or fails like a dropped connection. */
function body(bytes: Uint8Array, thenFail: boolean): ReadableStream<Uint8Array> {
  let sent = false
  return new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true
        controller.enqueue(bytes)
      } else if (thenFail) {
        controller.error(new TypeError('network error'))
      } else {
        controller.close()
      }
    },
  })
}

describe('a download that is interrupted', () => {
  it('resumes from the last byte it received, not from zero', async () => {
    const ranges: (string | null)[] = []
    let calls = 0
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      const range = new Headers(init.headers).get('range')
      ranges.push(range)
      calls += 1
      if (calls === 1) {
        // Dies 400 bytes into a 1000-byte file.
        return new Response(body(BOOK.slice(0, 400), true), {
          status: 200,
          headers: { 'content-length': '1000' },
        })
      }
      const start = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0)
      return new Response(body(BOOK.slice(start), false), {
        status: start > 0 ? 206 : 200,
        headers: {
          'content-length': String(1000 - start),
          ...(start > 0 ? { 'content-range': `bytes ${start}-999/1000` } : {}),
        },
      })
    }) as unknown as typeof fetch

    let added: File | null = null
    const manager = new DownloadManager({
      fetch: fakeFetch,
      addToLibrary: async (file) => {
        added = file
        return { id: 'book-1' }
      },
      asDuplicate: () => null,
      asLimit: () => null,
      sleep: async () => {},
      backoffMs: () => 0,
      maxAttempts: 3,
    })

    manager.start({ id: 1342, title: 'Pride and Prejudice' })
    await manager.idle()

    expect(ranges).toEqual([null, 'bytes=400-'])
    expect(manager.getSnapshot()[0].status).toBe('added')
    // The two halves joined into exactly the original file.
    expect(new Uint8Array(await added!.arrayBuffer())).toEqual(BOOK)
  })
})
