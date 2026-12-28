import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

// Same next-auth ESM problem as the other route tests: mocking lib/auth keeps
// the real module, and therefore next-auth, out of the graph entirely.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: async () => null,
    signIn: async () => {},
    signOut: async () => {},
  }),
}))

// The route's tests are about 404s and logging, so `read` only has to
// produce some stream; slicing by range is fileResponse's job and is tested
// against real files in lib/http/__tests__/file-response.test.ts.
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(async () => 'user-1'),
  canUserAccessKey: vi.fn(async () => true),
  size: vi.fn(async (): Promise<number | null> => 4),
  read: vi.fn(() => streamOf(new Uint8Array([0xff, 0xfb, 0x00, 0x00]))),
  events: [] as LogEvent[],
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
vi.mock('@/lib/audio/access', () => ({ canUserAccessKey: mocks.canUserAccessKey }))
vi.mock('@/lib/adapters', () => ({
  getAdapters: () => ({ storage: { size: mocks.size, read: mocks.read } }),
}))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => {
      mocks.events.push({ ...b, ...e })
    },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})

const { GET } = await import('@/app/api/audio/[key]/route')

const fetchKey = (key = 'renditions/kokoro/af_kore-9e46cb73/abc.mp3') =>
  GET(new Request(`http://localhost/api/audio/${encodeURIComponent(key)}`), {
    params: Promise.resolve({ key }),
  })

const failures = () => mocks.events.filter((e) => e.event === 'audio.fetch.failed')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.events.length = 0
  mocks.requireUserId.mockResolvedValue('user-1')
  mocks.canUserAccessKey.mockResolvedValue(true)
  mocks.size.mockResolvedValue(4)
  mocks.read.mockImplementation(() =>
    streamOf(new Uint8Array([0xff, 0xfb, 0x00, 0x00])),
  )
})

describe('GET /api/audio/[key] when storage itself is broken', () => {
  // A bare `catch` turned an unmounted disk, a missing LOCAL_STORAGE_DIR, an
  // EACCES and a dead database all into the same 404 as "this key isn't
  // yours" - and withRoute logs that at info, status 404. The whole book
  // played back as "audio missing" with nothing anywhere saying why.

  it('records the real cause at error level when the file is genuinely missing', async () => {
    // LocalAudioStorage.size() resolves null on ENOENT - it never rejects
    // (see lib/adapters/storage/local.ts). A rejected size() exercised a
    // shape the real adapter can't produce and left the actual missing-file
    // path (size -> null -> fileResponse returns null -> route throws)
    // uncovered.
    mocks.size.mockResolvedValue(null)
    const response = await fetchKey()
    expect(response.status).toBe(404)
    expect(failures()).toHaveLength(1)
    expect(failures()[0].level).toBe('error')
    expect(failures()[0].err?.message).toContain('Stored audio is missing')
  })

  it('records a permissions failure too, not just a missing file', async () => {
    mocks.size.mockRejectedValue(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    )
    await fetchKey()
    expect(failures()).toHaveLength(1)
    expect(failures()[0].err?.message).toContain('EACCES')
  })

  it('records a failure of the ownership check itself', async () => {
    // A dead database looked identical to a key belonging to someone else.
    mocks.canUserAccessKey.mockRejectedValue(new Error('connection terminated'))
    const response = await fetchKey()
    expect(response.status).toBe(404)
    expect(failures()).toHaveLength(1)
    expect(failures()[0].err?.message).toContain('connection terminated')
  })

  it('keeps the 404 body byte-identical to a key the user does not own', async () => {
    // Ownership must stay opaque: a caller must not be able to tell "not
    // yours" from "the disk fell off" by diffing the response.
    mocks.canUserAccessKey.mockResolvedValue(false)
    const denied = await fetchKey()
    const deniedBody = await denied.text()

    mocks.canUserAccessKey.mockResolvedValue(true)
    mocks.size.mockRejectedValue(new Error('EIO: i/o error'))
    const broken = await fetchKey()
    const brokenBody = await broken.text()

    expect(broken.status).toBe(denied.status)
    expect(brokenBody).toBe(deniedBody)
  })

  it('says nothing when the fetch simply succeeds', async () => {
    const response = await fetchKey()
    expect(response.status).toBe(200)
    expect(failures()).toHaveLength(0)
  })

  it('does not log a failure for a key the user does not own', async () => {
    // That is an ordinary miss, not a fault - logging it at error would make
    // the signal useless the first time someone shares a stale link.
    mocks.canUserAccessKey.mockResolvedValue(false)
    const response = await fetchKey()
    expect(response.status).toBe(404)
    expect(failures()).toHaveLength(0)
  })
})

describe('GET /api/audio/[key] range requests', () => {
  // How a Range header becomes a 206 is fileResponse's decision, tested
  // against real files in lib/http/__tests__/file-response.test.ts. What is
  // the route's own is handing it the request at all: without that every
  // seek refetches the whole file from byte zero, which held playback at
  // 0.00s through 25 seeks on a real 92s chunk.
  it('passes the Range header through to fileResponse', async () => {
    mocks.size.mockResolvedValue(1000)
    const res = await GET(
      new Request('http://localhost/api/audio/k', { headers: { range: 'bytes=100-199' } }),
      { params: Promise.resolve({ key: 'k' }) },
    )
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 100-199/1000')
  })
})
