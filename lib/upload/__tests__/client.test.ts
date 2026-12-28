import { describe, it, expect, vi, afterEach } from 'vitest'
import { uploadBook, DuplicateUploadError, LimitReachedError, type UploadStage } from '../client'
import { MAX_BOOK_BYTES } from '@/lib/book/formats'

// The parser is not what is under test; a stub keeps the file's bytes
// meaningful only to the hash. `parsed` is swapped per test when a test needs
// a particular shape of book.
const parsed = vi.hoisted(() => ({
  book: {
    title: 'Dune',
    author: 'Frank Herbert',
    chapters: [{ index: 0, title: 'One', text: 'x', blocks: [], depth: 0, matter: 'body' }],
    images: [] as { href: string; mediaType: string; bytes: Uint8Array }[],
    cover: null,
  },
}))
vi.mock('@/lib/epub/parse', () => ({
  parseEpub: async (_buffer: ArrayBuffer, onProgress?: (done: number, total: number) => void) => {
    onProgress?.(1, 2)
    onProgress?.(2, 2)
    return parsed.book
  },
}))

afterEach(() => vi.unstubAllGlobals())

describe('uploadBook', () => {
  it('refuses a file over the size cap before reading it or calling the server', async () => {
    // Nothing capped the file, so a 300 MB EPUB was read into the tab and
    // unpacked until the browser gave up. The cap has to fire first.
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const file = new File([], 'huge.epub')
    Object.defineProperty(file, 'size', { value: MAX_BOOK_BYTES + 1 })
    const read = vi.spyOn(file, 'arrayBuffer')

    await expect(uploadBook(file, () => {})).rejects.toThrow(/100 MB/)
    expect(read).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the file hash and turns a 409 into DuplicateUploadError before any chapter goes up', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ error: 'duplicate', book: { id: 'b1', title: 'Dune' } }, { status: 409 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const file = new File(['abc'], 'dune.epub')
    const err = await uploadBook(file, () => {}).catch((e) => e)

    expect(err).toBeInstanceOf(DuplicateUploadError)
    expect(err.book).toEqual({ id: 'b1', title: 'Dune' })
    // Only the create call: no book existed, so nothing was sent or cleaned up.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/books')
    expect(JSON.parse(init.body as string).contentHash).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('weights the ring by bytes sent, so a small batch does not read as half the upload', async () => {
    // A ring that stepped per request would jump to 1/2 after a 1 KB batch
    // and then stall on the 1 MB one behind it. The fraction has to be the
    // bytes on the wire: each body as sent, plus each image's bytes.
    const original = parsed.book
    parsed.book = {
      ...original,
      chapters: [
        { index: 0, title: 'One', text: 'a'.repeat(1_000), blocks: [], depth: 0, matter: 'body' },
        { index: 1, title: 'Two', text: 'b'.repeat(999_500), blocks: [], depth: 0, matter: 'body' },
      ],
      images: [{ href: 'p.png', mediaType: 'image/png', bytes: new Uint8Array(500) }],
    }
    const chapterBodies: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/chapters')) chapterBodies.push(new TextEncoder().encode(init.body as string).length)
        return Response.json({ id: 'b1' })
      }),
    )

    const stages: UploadStage[] = []
    await uploadBook(new File(['abc'], 'dune.epub'), (s) => stages.push(s))
    parsed.book = original

    // Two batches (the texts together overflow one) and one image.
    expect(chapterBodies).toHaveLength(2)
    const total = chapterBodies[0] + chapterBodies[1] + 500

    const phases = stages.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1])
    expect(phases).toEqual(['reading', 'chapters', 'text', 'images', 'ready'])

    const of = (phase: string) => stages.filter((s) => s.phase === phase).map((s) => s.fraction)
    expect(of('reading')).toEqual([0])
    expect(of('chapters')).toEqual([0.5, 1])
    // Before each batch and after it; after the 1 KB batch the ring has barely moved.
    const text = of('text')
    expect(text[0]).toBe(0)
    expect(text[1]).toBeCloseTo(chapterBodies[0] / total, 10)
    expect(text[1]).toBeLessThan(0.01)
    expect(text[2]).toBeCloseTo((chapterBodies[0] + chapterBodies[1]) / total, 10)
    expect(of('images')[1]).toBe(1)
    expect(of('ready')).toEqual([1])
    // Once bytes start going up the ring only ever fills.
    const sending = stages.filter((s) => s.phase !== 'reading' && s.phase !== 'chapters')
    sending.forEach((s, i) => {
      if (i > 0) expect(s.fraction).toBeGreaterThanOrEqual(sending[i - 1].fraction)
    })
  })

  it('rides out a deploy swap and resumes an unfinished upload without resending stored chapters', async () => {
    // A deploy replaces the app's containers one at a time, so a request can
    // land on a 503 mid-upload. Before this, the first failed request deleted
    // the book and the reader started again from the file picker. Now the 503
    // is repeated, and a book left unfinished is continued: the server says
    // which chapters it has, and only the rest go up.
    // Jitter pinned to its minimum, so the wait is 250 ms of real time. (Fake
    // timers cannot drive this: the retry's timer is only set after the
    // file's hash, which resolves outside the fake clock.)
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const original = parsed.book
    parsed.book = {
      ...original,
      chapters: [
        { index: 0, title: 'One', text: 'a', blocks: [], depth: 0, matter: 'body' },
        { index: 1, title: 'Two', text: 'b', blocks: [], depth: 0, matter: 'body' },
      ],
    }
    const sent: number[][] = []
    let finalizeBody = ''
    let chapterCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url === '/api/books') return Response.json({ id: 'b1', resumed: true, have: [0] }, { status: 201 })
        if (url.endsWith('/chapters')) {
          if (chapterCalls++ === 0) return new Response('', { status: 503 })
          sent.push(JSON.parse(init.body as string).chapters.map((c: { index: number }) => c.index))
        }
        if (url.endsWith('/finalize')) finalizeBody = init.body as string
        return Response.json({ id: 'b1' })
      }),
    )

    await uploadBook(new File(['abc'], 'dune.epub'), () => {})
    parsed.book = original
    vi.restoreAllMocks()

    expect(chapterCalls).toBe(2) // one 503, one success
    expect(sent).toEqual([[1]]) // chapter 0 was already stored
    expect(JSON.parse(finalizeBody)).toEqual({ chapters: 2 })
  })

  it('retries the cleanup delete after a failed upload, so a brief outage does not leave a half-built book', async () => {
    // Regression: the upload failed because the server was unreachable, the
    // one delete sent into the same outage failed too, and the half-built
    // book stayed on the shelf.
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const deletes: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (init?.method === 'DELETE') {
          deletes.push(deletes.length)
          return new Response('', { status: deletes.length < 3 ? 503 : 200 })
        }
        if (url === '/api/books') return Response.json({ id: 'b1' }, { status: 201 })
        return Response.json({ error: 'nope' }, { status: 400 }) // fails the upload at once, no retry
      }),
    )

    await expect(uploadBook(new File(['abc'], 'dune.epub'), () => {})).rejects.toThrow('nope')
    expect(deletes).toHaveLength(3) // two 503s, then the delete lands
    vi.restoreAllMocks()
  })

  it('turns a plan-limit 429 into LimitReachedError, and leaves any other 429 a plain Error', async () => {
    // A sixth book answered with a bare "Request failed" sentence, so the
    // reader was told nothing about Free's shelf or what to do. The 429
    // body's `reason` is what the limit sheet opens on. A rate-limit 429
    // carries no reason and must not open it: it is not a plan limit.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: 'This account holds its limit of 5 books.', reason: 'books' }, { status: 429 }),
      ),
    )
    const limited = await uploadBook(new File(['abc'], 'dune.epub'), () => {}).catch((e) => e)
    expect(limited).toBeInstanceOf(LimitReachedError)
    expect(limited.reason).toBe('books')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'Too many requests', code: 'rate_limited' }, { status: 429 })),
    )
    const throttled = await uploadBook(new File(['abc'], 'dune.epub'), () => {}).catch((e) => e)
    expect(throttled).not.toBeInstanceOf(LimitReachedError)
    expect(throttled.message).toBe('Too many requests')
  })
})
