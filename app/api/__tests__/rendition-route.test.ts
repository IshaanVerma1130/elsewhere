import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { MAX_VOICE_ID } from '@/lib/api/validation'
import { MAX_RENDITION_BYTES, RenditionValidationError, encodeMp3 } from '@/lib/audio/mp3'

const TEST_DB = process.env.DATABASE_URL_TEST

// Same reasoning as synthesize-route.test.ts: lib/auth pulls in next-auth,
// whose ESM shape a bare Node/Vitest loader can't resolve. Mocking lib/auth
// keeps the real module out of the graph.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: async () => null,
    signIn: async () => {},
    signOut: async () => {},
  }),
}))

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  storeRendition: vi.fn(),
  ttsProviderId: vi.fn(() => 'kokoro'),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
// The pipeline is exercised for real by lib/pipeline/__tests__/synthesize.test.ts
// against Postgres, and by the storage-model describe block below (which
// swaps this mock for the real implementation); everywhere else in this file
// is about what the ROUTE does with the request body and hands back to the
// caller.
vi.mock('@/lib/pipeline/synthesize', () => ({ storeRendition: mocks.storeRendition }))
// Only ttsProviderId is faked - getFileStorage and everything else stays
// real, because the storage-model describe block below runs the actual
// storeRendition against it (a fake storage object would prove nothing about
// whether files really land under LOCAL_STORAGE_DIR).
vi.mock('@/lib/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/adapters')>()
  return { ...actual, ttsProviderId: mocks.ttsProviderId }
})

const { POST } = await import('@/app/api/chunks/[id]/rendition/route')

function params() {
  return { params: Promise.resolve({ id: 'c1' }) }
}

/**
 * A fake network the route reads from, one chunk per underlying `pull()`.
 * Tracks how many times the route itself called `reader.read()` and whether
 * it ever canceled the reader, so a test can tell a bounded streaming read
 * apart from a full buffer-then-measure read.
 *
 * Counting the underlying source's own `pull()` calls would not work here:
 * the Web Streams spec keeps one item pre-fetched ahead of the consumer
 * (its default queuing strategy has a highWaterMark of 1), so `pull()` fires
 * one extra time on its own regardless of what the consumer does — that is
 * an implementation detail of ReadableStream, not evidence about the route.
 * Instrumenting `reader.read()` instead measures exactly what the route
 * asked for: a route that calls `request.arrayBuffer()` internally drains
 * every chunk with repeated `read()` calls until the stream closes, while a
 * route that bails out on crossing the cap calls `read()` only as many times
 * as it takes to notice that and stops.
 */
function trackedStream(chunkSizes: number[]) {
  let produced = 0
  let readCalls = 0
  let canceled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (produced >= chunkSizes.length) {
        controller.close()
        return
      }
      controller.enqueue(new Uint8Array(chunkSizes[produced]))
      produced += 1
    },
    cancel() {
      canceled = true
    },
  })
  // request.body === stream (verified against Node's fetch implementation),
  // so patching the instance here is visible to the route's own
  // `request.body.getReader()` call.
  const originalGetReader = stream.getReader.bind(stream)
  ;(stream as unknown as { getReader: () => ReadableStreamDefaultReader<Uint8Array> }).getReader =
    () => {
      const reader = originalGetReader()
      const originalRead = reader.read.bind(reader)
      reader.read = (() => {
        readCalls += 1
        return originalRead()
      }) as typeof reader.read
      return reader
    }
  return { stream, getReadCalls: () => readCalls, wasCanceled: () => canceled }
}

/**
 * Real, valid MP3 bytes — not a fake fixture — so a test built on top of it
 * genuinely exercises the same shape of body the browser TTS provider will
 * actually upload.
 */
function makeMp3Bytes(): Uint8Array {
  const sampleRate = 8000
  const durationSeconds = 0.5
  const pcm = new Int16Array(Math.round(sampleRate * durationSeconds))
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / sampleRate))
  }
  return encodeMp3(pcm, sampleRate)
}

/**
 * A second, genuinely different set of valid MP3 bytes (different frequency
 * and duration, so a longer, byte-distinct file) - for a test that must tell
 * "the file was never touched" apart from "the file was overwritten with
 * bytes that happen to match", which makeMp3Bytes() alone (deterministic,
 * same bytes every call) cannot do.
 */
function makeMp3BytesAlt(): Uint8Array {
  const sampleRate = 8000
  const durationSeconds = 1
  const pcm = new Int16Array(Math.round(sampleRate * durationSeconds))
  for (let i = 0; i < pcm.length; i += 1) {
    pcm[i] = Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate))
  }
  return encodeMp3(pcm, sampleRate)
}

/** Delivers exactly the given chunks, one per `pull()`, in order. */
function chunkedStream(chunks: Uint8Array[]) {
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(chunks[index])
      index += 1
    },
  })
}

function postWithBody(
  body: BodyInit | null,
  init: {
    voice?: string
    duration?: string
    contentLength?: string
    /** Declared body size (x-expected-bytes). Inferred from a Uint8Array body when omitted. */
    expectedBytes?: number
    /** x-device-id. Defaults to 'laptop'; pass null to omit the header. */
    deviceId?: string | null
  } = {},
) {
  const voice = init.voice ?? 'af_heart'
  const duration = init.duration ?? '1000'
  const headers: Record<string, string> = {}
  if (init.contentLength !== undefined) headers['content-length'] = init.contentLength
  const deviceId = init.deviceId === undefined ? 'laptop' : init.deviceId
  if (deviceId !== null) headers['x-device-id'] = deviceId
  const expected = init.expectedBytes ?? (body instanceof Uint8Array ? body.length : undefined)
  if (expected !== undefined) headers['x-expected-bytes'] = String(expected)
  const request = new Request(
    `http://localhost/api/chunks/c1/rendition?voice=${voice}&duration=${duration}`,
    {
      method: 'POST',
      headers,
      body: body ?? undefined,
      // Node's fetch requires this when the body is a stream.
      ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
    } as RequestInit,
  )
  return POST(request, params())
}


/**
 * A duration-only report: no audio body at all, just how long the client's
 * own copy plays. Chosen by content-type (application/json), not by how the
 * deployment is configured - see the route's own comment.
 */
function postJson(
  body: unknown,
  init: { voice?: string; deviceId?: string | null } = {},
) {
  const voice = init.voice ?? 'af_heart'
  const deviceId = init.deviceId === undefined ? 'laptop' : init.deviceId
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (deviceId !== null) headers['x-device-id'] = deviceId
  const request = new Request(`http://localhost/api/chunks/c1/rendition?voice=${voice}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return POST(request, params())
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireUserId.mockResolvedValue('user-1')
  mocks.ttsProviderId.mockReturnValue('kokoro')
  mocks.storeRendition.mockResolvedValue({ renditionId: 'r1', durationMs: 1000, sizeBytes: 100, cached: false })
})

describe('POST /api/chunks/[id]/rendition — oversize body streaming guard', () => {
  it('rejects a body over the cap with 413 and cancels the stream instead of buffering it', async () => {
    // First chunk lands exactly on the cap (no trigger yet); the second
    // tips the running total over it. A third chunk is offered so a
    // buffering implementation (which drains the whole stream before
    // measuring) would be caught pulling again after it should have
    // stopped.
    const { stream, getReadCalls, wasCanceled } = trackedStream([
      MAX_RENDITION_BYTES,
      1,
      1,
    ])

    const response = await postWithBody(stream)

    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'Audio body is too large' })
    // Two read() calls: the first lands exactly on the cap (no trigger),
    // the second tips the running total over it and the route stops right
    // there — it never issues a third read() for the chunk still queued up
    // behind the excess byte.
    expect(getReadCalls()).toBe(2)
    expect(wasCanceled()).toBe(true)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('accepts a body of exactly the cap size (off-by-one)', async () => {
    const { stream } = trackedStream([MAX_RENDITION_BYTES])

    const response = await postWithBody(stream, { expectedBytes: MAX_RENDITION_BYTES })

    expect(response.status).toBe(200)
    expect(mocks.storeRendition).toHaveBeenCalledTimes(1)
    const bytesArg = mocks.storeRendition.mock.calls[0][4] as Uint8Array
    expect(bytesArg.length).toBe(MAX_RENDITION_BYTES)
  })

  it('rejects early on a Content-Length that already exceeds the cap, without reading the body', async () => {
    const { stream, getReadCalls } = trackedStream([MAX_RENDITION_BYTES, 1])

    const response = await postWithBody(stream, {
      contentLength: String(MAX_RENDITION_BYTES + 1_000_000),
    })

    expect(response.status).toBe(413)
    // Rejected purely on the header — the stream was never touched.
    expect(getReadCalls()).toBe(0)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('still rejects an oversized body when Content-Length lies and claims a small size', async () => {
    // A third chunk is queued up behind the one that tips the cap (same
    // shape as the first test in this block) so the underlying stream is
    // still open, not already self-closed, at the moment the route calls
    // reader.cancel() — otherwise cancel() on an already-closed stream is a
    // spec-mandated no-op and would falsely look like the route never
    // canceled anything.
    const { stream, wasCanceled } = trackedStream([MAX_RENDITION_BYTES, 1, 1])

    const response = await postWithBody(stream, { contentLength: '10' })

    expect(response.status).toBe(413)
    expect(wasCanceled()).toBe(true)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('still succeeds for a normal small upload', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    const response = await postWithBody(bytes)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ renditionId: 'r1', durationMs: 1000, sizeBytes: 100, cached: false })
    expect(mocks.storeRendition).toHaveBeenCalledTimes(1)
  })

  it('returns 400 when the request has no body', async () => {
    const response = await postWithBody(null)

    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })
})

// The x-expected-bytes-too-short decision itself is covered by the
// integration test below ('stores nothing when the body is shorter than
// declared'), which also proves the stronger claim (no file, no row) a
// mocked unit test here could not.

describe('POST /api/chunks/[id]/rendition — multi-chunk reassembly', () => {
  it('reassembles a body delivered across several differently-sized chunks byte-for-byte', async () => {
    const mp3 = makeMp3Bytes()

    // At least three chunks, not all equal, with a single-byte chunk in the
    // mix: an offset bug that assumed uniform chunk sizes (e.g. advancing
    // by a fixed stride, or off by a byte per chunk) would corrupt some
    // bytes without changing the total length — assertMp3 only inspects the
    // first frame header, so a length-only or status-only assertion would
    // not catch that, and the corruption would only surface when someone
    // sat down to listen to the finished audiobook.
    const firstSize = 1
    const secondSize = Math.floor((mp3.length - firstSize) / 3)
    const thirdSize = mp3.length - firstSize - secondSize
    const chunks = [
      mp3.slice(0, firstSize),
      mp3.slice(firstSize, firstSize + secondSize),
      mp3.slice(firstSize + secondSize),
    ]
    // Sanity on the test's own setup: chunks actually cover the whole body
    // and are not all the same size.
    expect(chunks.reduce((sum, c) => sum + c.length, 0)).toBe(mp3.length)
    expect(new Set(chunks.map((c) => c.length)).size).toBeGreaterThan(1)
    expect(thirdSize).toBeGreaterThan(0)

    const response = await postWithBody(chunkedStream(chunks), { expectedBytes: mp3.length })

    expect(response.status).toBe(200)
    expect(mocks.storeRendition).toHaveBeenCalledTimes(1)
    const bytesArg = mocks.storeRendition.mock.calls[0][4] as Uint8Array
    // Full byte-for-byte comparison, not just a length check — this is the
    // assertion a wrong offset (which preserves total length) would fail.
    expect(bytesArg).toEqual(mp3)
  })
})

describe('POST /api/chunks/[id]/rendition — other behavior', () => {
  it('trims a whitespace-only voice param and rejects it', async () => {
    const response = await postWithBody(new Uint8Array([1]), { voice: '%20' })
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('returns 404 for a chunk the user does not own', async () => {
    mocks.storeRendition.mockRejectedValue(new NotFoundError('Chunk not found'))
    const response = await postWithBody(new Uint8Array([1]))
    expect(response.status).toBe(404)
  })

  it('returns 400 for a RenditionValidationError, not 500', async () => {
    mocks.storeRendition.mockRejectedValue(new RenditionValidationError('Audio body is not MP3 data'))
    const response = await postWithBody(new Uint8Array([1]))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Audio body is not MP3 data')
  })

  it('returns 401 when unauthenticated, not 500', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    const response = await postWithBody(new Uint8Array([1]))
    expect(response.status).toBe(401)
  })

  it('returns 500 (not 401) when the auth check itself fails', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('connect ECONNREFUSED'))
    const response = await postWithBody(new Uint8Array([1]))
    expect(response.status).toBe(500)
  })
})

describe('POST /api/chunks/:id/rendition with an over-long voice', () => {
  // The three endpoints that build the (chunkId, providerId, voiceId)
  // rendition key capped this at 64, 100 and not at all. Unbounded, the value
  // became a path segment that failed writeFile with ENAMETOOLONG inside
  // storeRendition's try - so the catch marked a chunk whose text and prior
  // audio were fine as `failed`, and incremented its attempt counter.
  it('rejects it at the door rather than failing a healthy chunk', async () => {
    const response = await postWithBody(makeMp3Bytes() as BodyInit, { voice: 'v'.repeat(300) })
    expect(response.status).toBe(400)
    // The point of the fix: the pipeline is never reached, so nothing can
    // record a client mistake as a synthesis failure.
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('accepts a voice at exactly the shared cap', async () => {
    const response = await postWithBody(makeMp3Bytes() as BodyInit, { voice: 'v'.repeat(MAX_VOICE_ID) })
    expect(response.status).not.toBe(400)
    expect(mocks.storeRendition).toHaveBeenCalled()
  })
})


describe('POST /api/chunks/[id]/rendition — duration-only reports', () => {
  it('accepts a JSON duration and stores no bytes', async () => {
    const response = await postJson({ durationMs: 4321 })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ renditionId: 'r1', durationMs: 1000, sizeBytes: 100, cached: false })
    expect(mocks.storeRendition).toHaveBeenCalledTimes(1)
    const call = mocks.storeRendition.mock.calls[0]
    expect(call[4]).toBeNull() // no bytes
    expect(call[5]).toBe(4321)
    expect(call[6]).toEqual({ deviceId: 'laptop', deviceLabel: null })
  })

  // A missing x-device-id on this path must never fall through as null: an
  // unclaimed device book is claimed by whichever id storeRendition sees
  // first, so a null id would claim it for "no device" permanently.
  it('rejects a duration-only report with no x-device-id', async () => {
    const response = await postJson({ durationMs: 1000 }, { deviceId: null })
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('rejects a non-numeric duration rather than letting it reach the timeline', async () => {
    // Every slot position in a 448-chunk book is a running sum of these.
    const response = await postJson({ durationMs: 'soon' })
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('rejects a missing duration', async () => {
    const response = await postJson({})
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('rejects a malformed JSON body with 400, not 500', async () => {
    const response = await postJson('{ not json')
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('still validates the voice before anything else', async () => {
    const response = await postJson({ durationMs: 1000 }, { voice: 'v'.repeat(300) })
    expect(response.status).toBe(400)
    expect(mocks.storeRendition).not.toHaveBeenCalled()
  })

  it('never applies the byte cap, because there are no bytes to cap', async () => {
    // A content-length that would 413 on the upload path is simply
    // irrelevant here - a duration-only report is chosen by content-type,
    // before the byte-cap logic ever runs.
    const request = new Request('http://localhost/api/chunks/c1/rendition?voice=af_heart', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(MAX_RENDITION_BYTES + 1_000_000),
        'x-device-id': 'laptop',
      },
      body: JSON.stringify({ durationMs: 1000 }),
    })
    const response = await POST(request, params())
    expect(response.status).toBe(200)
  })

  it('still answers 404 for a chunk the user does not own', async () => {
    mocks.storeRendition.mockRejectedValue(new NotFoundError('Chunk not found'))
    expect((await postJson({ durationMs: 1000 })).status).toBe(404)
  })

  it('still answers 400 for a RenditionValidationError, not 500', async () => {
    mocks.storeRendition.mockRejectedValue(new RenditionValidationError('Invalid audio duration'))
    const response = await postJson({ durationMs: 1000 })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('Invalid audio duration')
  })

  it('still answers 401 when unauthenticated', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    expect((await postJson({ durationMs: 1000 })).status).toBe(401)
  })
})

// This block drives the REAL storeRendition (lib/pipeline/synthesize.ts)
// against the test database - a mock would only prove the route calls a
// mock correctly, never that a book with no reservation, or the wrong
// device, actually gets refused, or that a short body leaves neither a row
// nor a file behind. Three decisions from the task brief, plus two more
// from the controller's Part 3 rulings that nothing else here covers.
describe.skipIf(!TEST_DB)('POST /api/chunks/[id]/rendition — storage model', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let quota: typeof import('@/lib/storage/quota')
  let getFileStorage: typeof import('@/lib/adapters').getFileStorage
  let renditionKey: typeof import('@/lib/pipeline/synthesize').renditionKey
  let realStoreRendition: typeof import('@/lib/pipeline/synthesize').storeRendition
  let userId: string
  let bookId: string
  let chunkId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures - this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts).
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    quota = await import('@/lib/storage/quota')
    ;({ getFileStorage } = await import('@/lib/adapters'))
    ;({ storeRendition: realStoreRendition, renditionKey } = await vi.importActual<
      typeof import('@/lib/pipeline/synthesize')
    >('@/lib/pipeline/synthesize'))
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  async function seedBook(): Promise<{ bookId: string; chunkId: string }> {
    const { id: id } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, id, [
      { index: 0, title: 'One', text: 'The first chapter has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, id)
    const content = await ingest.getBookWithContent(userId, id)
    return { bookId: id, chunkId: content!.chunks[0].id }
  }

  async function setHome(id: string, opts: { home: 'cloud' | 'device'; deviceId: string | null }) {
    await db.update(schema.books)
      .set({ audioHome: opts.home, audioDeviceId: opts.deviceId })
      .where(eq(schema.books.id, id))
  }

  async function reserveFor(id: string, bytes: number, deviceId = 'laptop') {
    return quota.reserve(userId, id, { kind: 'generate-to-cloud', bytes, deviceId })
  }

  async function renditionFor(cId: string) {
    const [row] = await db.select().from(schema.audioRenditions).where(eq(schema.audioRenditions.chunkId, cId))
    return row
  }

  async function bookRow(id: string) {
    const [row] = await db.select().from(schema.books).where(eq(schema.books.id, id))
    return row
  }

  function ctx(cId: string) {
    return { params: Promise.resolve({ id: cId }) }
  }

  function uploadRequest(cId: string, bytes: Uint8Array, opts: { expected: number; deviceId?: string }) {
    return new Request(
      `http://localhost/api/chunks/${cId}/rendition?voice=af_heart&duration=1500`,
      {
        method: 'POST',
        headers: {
          'content-type': 'audio/mpeg',
          'x-expected-bytes': String(opts.expected),
          'x-device-id': opts.deviceId ?? 'laptop',
        },
        body: bytes,
      } as RequestInit,
    )
  }

  function durationRequest(cId: string, durationMs: number, opts: { deviceId: string }) {
    return new Request(`http://localhost/api/chunks/${cId}/rendition?voice=af_heart`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': opts.deviceId },
      body: JSON.stringify({ durationMs }),
    })
  }

  beforeEach(async () => {
    createdUserIds = []
    userId = await createTestUser()
    mocks.requireUserId.mockResolvedValue(userId)
    mocks.storeRendition.mockImplementation(realStoreRendition)
    ;({ bookId, chunkId } = await seedBook())
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  // A cut connection delivers a short body. It must leave nothing behind
  // that playback would trust: no file under the real key, no row.
  it('stores nothing when the body is shorter than declared', async () => {
    await reserveFor(bookId, 10_000)
    const mp3 = makeMp3Bytes()
    const res = await POST(
      uploadRequest(chunkId, mp3.subarray(0, mp3.length - 10), { expected: mp3.length }),
      ctx(chunkId),
    )
    expect(res.status).toBe(400)
    expect(await renditionFor(chunkId)).toBeUndefined()
    expect(await getFileStorage().exists(renditionKey(chunkId, 'kokoro', 'af_heart'))).toBe(false)
  })

  // Uploads are admitted by a reservation; without one the quota is unguarded.
  it('refuses audio for a book with no reservation', async () => {
    await setHome(bookId, { home: 'cloud', deviceId: null })
    const mp3 = makeMp3Bytes()
    const res = await POST(uploadRequest(chunkId, mp3, { expected: mp3.length }), ctx(chunkId))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'no-reservation' })
  })

  // A device book is generated on its device only; a second browser writing
  // rows for it would leave the book's audio in two places.
  it('refuses a passage for a device book from another device', async () => {
    await setHome(bookId, { home: 'device', deviceId: 'laptop' })
    const res = await POST(durationRequest(chunkId, 1500, { deviceId: 'phone' }), ctx(chunkId))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'wrong-device' })
  })

  // R2: an unclaimed device book (legacy, or one that has never had a write)
  // is not "another device" - the first browser to write to it claims it.
  it('claims an unclaimed device book for the first device that writes to it', async () => {
    await setHome(bookId, { home: 'device', deviceId: null })
    const res = await POST(durationRequest(chunkId, 1500, { deviceId: 'phone' }), ctx(chunkId))
    expect(res.status).toBe(200)
    expect((await bookRow(bookId)).audioDeviceId).toBe('phone')
  })

  // R3: a cloud book's in-transit row may only be written by the device
  // holding its live reservation - otherwise any browser could null a
  // stored passage's key and strand it.
  it('refuses a duration-only write on a cloud book from a device other than the reservation\'s', async () => {
    await reserveFor(bookId, 10_000, 'laptop')
    const res = await POST(durationRequest(chunkId, 1500, { deviceId: 'phone' }), ctx(chunkId))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'wrong-device' })
  })

  // The core of R1: every check has to run BEFORE the write, never after,
  // because storage keys are deterministic - a refused upload that still
  // reached storage.put would silently overwrite whatever real recording
  // was already sitting under that same key.
  it('leaves an already-stored file untouched when an upload is refused for the wrong device', async () => {
    await reserveFor(bookId, 10_000, 'laptop')
    const key = renditionKey(chunkId, 'kokoro', 'af_heart')
    const original = makeMp3Bytes()
    await getFileStorage().put(key, original, 'audio/mpeg')

    const attempted = makeMp3BytesAlt()
    const res = await POST(
      uploadRequest(chunkId, attempted, { expected: attempted.length, deviceId: 'phone' }),
      ctx(chunkId),
    )

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'wrong-device' })
    expect(await getFileStorage().get(key)).toEqual(original)
  })
})
