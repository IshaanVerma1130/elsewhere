import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  getPosition: vi.fn(),
  savePosition: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireUserId: mocks.requireUserId }))
// The library already has its own integration coverage (against real
// Postgres) in lib/player/__tests__/position.test.ts. This file is about
// what the ROUTE hands back to the browser, so the library is mocked to
// keep these fast unit tests of the HTTP layer only.
vi.mock('@/lib/player/position', () => ({
  getPosition: mocks.getPosition,
  savePosition: mocks.savePosition,
}))

import { GET, PUT, POST } from '@/app/api/books/[id]/position/route'
import { NotFoundError } from '@/lib/pipeline/ingest'

const params = Promise.resolve({ id: 'book-1' })
const getReq = (url = 'http://localhost/api/books/book-1/position') => new Request(url)

function putReq(body: unknown) {
  return new Request('http://localhost/api/books/book-1/position', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function putReqRaw(rawBody: string) {
  return new Request('http://localhost/api/books/book-1/position', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: rawBody,
  })
}

beforeEach(() => {
  mocks.requireUserId.mockReset()
  mocks.getPosition.mockReset()
  mocks.savePosition.mockReset()
})

describe('GET /api/books/[id]/position', () => {
  it('answers 401 when signed out', async () => {
    mocks.requireUserId.mockRejectedValue(new Error('UNAUTHORIZED'))
    const res = await GET(getReq(), { params })
    expect(res.status).toBe(401)
  })

  it('returns the saved position for the owner', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.getPosition.mockResolvedValue({ chunkIndex: 12, offsetMs: 3400 })
    const res = await GET(getReq(), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ chunkIndex: 12, offsetMs: 3400 })
  })

  it("answers 404 for a book the user does not own", async () => {
    mocks.requireUserId.mockResolvedValue('u2')
    mocks.getPosition.mockRejectedValue(new NotFoundError('Book not found'))
    const res = await GET(getReq(), { params })
    expect(res.status).toBe(404)
  })
})

describe('PUT /api/books/[id]/position', () => {
  it('saves a valid position and answers 200', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    mocks.savePosition.mockResolvedValue(undefined)
    const res = await PUT(putReq({ chunkIndex: 12, offsetMs: 3400 }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    // The position itself; the fifth argument is the shelf hint, which
    // decorates a library card and is no part of what this route is for.
    expect(mocks.savePosition).toHaveBeenCalledWith(
      'u1', 'book-1', 12, 3400, expect.anything(),
    )
  })

  it('answers 400, not 500, for a body that is not valid JSON at all', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const res = await PUT(putReqRaw('not json'), { params })
    expect(res.status).toBe(400)
    // request.json() throws before the route ever reaches savePosition.
    expect(mocks.savePosition).not.toHaveBeenCalled()
  })

  // The coercion path: PUT does Number(chunkIndex) / Number(offsetMs) on an
  // unvalidated body and hands the result straight to savePosition - it does
  // NOT pre-validate before calling it (see route.ts: there is no branch
  // between parsing the body and the `await savePosition(...)` call). So
  // savePosition IS called here, with the coerced NaN, and it is
  // savePosition's own Number.isInteger guard that must turn that into a
  // ValidationError -> 400. Stubbing the mock to just return 400 would prove
  // nothing about that guard, so these two tests delegate the mock to the
  // REAL savePosition (lib/player/position.ts) instead. The guard throws
  // before savePosition ever reaches assertOwnedBook/the database, so this
  // stays a fast unit test in the normal case - confirmed by the mutation
  // check in the task report, where removing the guard makes the call fall
  // through to a real (failing, book-not-found) database lookup instead.
  it('answers 400 for a body missing both fields (Number(undefined) is NaN)', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const { savePosition: realSavePosition } = await vi.importActual<
      typeof import('@/lib/player/position')
    >('@/lib/player/position')
    mocks.savePosition.mockImplementation(realSavePosition)

    const res = await PUT(putReq({}), { params })

    expect(res.status).toBe(400)
    // Pins that the 400 came from savePosition's own guard being called with
    // the coerced NaN - not from some earlier, different check.
    expect(mocks.savePosition).toHaveBeenCalledWith('u1', 'book-1', NaN, NaN, expect.anything())
  })

  it('answers 400 for a non-numeric chunkIndex', async () => {
    mocks.requireUserId.mockResolvedValue('u1')
    const { savePosition: realSavePosition } = await vi.importActual<
      typeof import('@/lib/player/position')
    >('@/lib/player/position')
    mocks.savePosition.mockImplementation(realSavePosition)

    const res = await PUT(putReq({ chunkIndex: 'abc', offsetMs: 0 }), { params })

    expect(res.status).toBe(400)
  })

  it("answers 404 for a book the user does not own", async () => {
    mocks.requireUserId.mockResolvedValue('u2')
    mocks.savePosition.mockRejectedValue(new NotFoundError('Book not found'))
    const res = await PUT(putReq({ chunkIndex: 0, offsetMs: 0 }), { params })
    expect(res.status).toBe(404)
  })
})

describe('POST /api/books/:id/position (the tab-close beacon)', () => {
  // navigator.sendBeacon can ONLY issue POST. With PUT alone, every save made
  // as a tab went away came back 405 and was silently lost - which is the one
  // moment the beacon exists for, since timeupdate stops firing the instant
  // playback pauses.
  const params = () => ({ params: Promise.resolve({ id: 'b1' }) })
  const beacon = (body: unknown) =>
    POST(
      new Request('http://localhost/api/books/b1/position', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      params(),
    )

  beforeEach(() => {
    mocks.requireUserId.mockResolvedValue('user-1')
    mocks.savePosition.mockReset()
    mocks.savePosition.mockResolvedValue(undefined)
  })

  it('accepts a beacon and saves the position', async () => {
    const res = await beacon({ chunkIndex: 12, offsetMs: 3400 })
    expect(res.status).toBe(200)
    expect(mocks.savePosition).toHaveBeenCalledWith('user-1', 'b1', 12, 3400, expect.anything())
  })

  it('saves exactly what PUT would', async () => {
    await beacon({ chunkIndex: 7, offsetMs: 1000 })
    const viaBeacon = mocks.savePosition.mock.calls[0]
    mocks.savePosition.mockReset()
    await PUT(
      new Request('http://localhost/api/books/b1/position', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chunkIndex: 7, offsetMs: 1000 }),
      }),
      params(),
    )
    expect(mocks.savePosition.mock.calls[0]).toEqual(viaBeacon)
  })

  it('still rejects an unauthenticated beacon', async () => {
    mocks.requireUserId.mockRejectedValue(
      Object.assign(new Error('nope'), { name: 'UnauthorizedError' }),
    )
    const res = await beacon({ chunkIndex: 1, offsetMs: 0 })
    expect([401, 500]).toContain(res.status)
    expect(mocks.savePosition).not.toHaveBeenCalled()
  })

  it('rejects a malformed beacon body rather than saving nonsense', async () => {
    const res = await POST(
      new Request('http://localhost/api/books/b1/position', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not json',
      }),
      params(),
    )
    expect(res.status).toBe(400)
  })
})
