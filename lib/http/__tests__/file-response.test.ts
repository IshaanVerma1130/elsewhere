import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalAudioStorage } from '@/lib/adapters/storage/local'
import { fileResponse } from '../file-response'

const HEAD = { contentType: 'audio/mpeg', cacheControl: 'private, max-age=31536000, immutable' }

describe('fileResponse', () => {
  let root: string
  let storage: LocalAudioStorage
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'file-response-'))
    storage = new LocalAudioStorage(root)
    await storage.put('renditions/a.mp3', Uint8Array.from({ length: 100 }, (_, i) => i), 'audio/mpeg')
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  // A seek must cost the bytes it asks for. The route used to read the whole
  // file into memory for every Range request and slice it afterwards.
  it('answers a range with exactly those bytes and a 206', async () => {
    const res = await fileResponse(storage, 'renditions/a.mp3',
      new Request('http://x', { headers: { range: 'bytes=10-19' } }), HEAD)
    expect(res!.status).toBe(206)
    expect(res!.headers.get('content-range')).toBe('bytes 10-19/100')
    expect([...new Uint8Array(await res!.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19])
  })

  // Open-ended, suffix and overlong ranges are what a media element actually
  // sends. A suffix read backwards serves the wrong audio for a seek near the
  // end of a chunk; an unclamped end asks the disk for bytes that are not there.
  it.each([
    ['bytes=90-', 'bytes 90-99/100', [90, 99]],
    ['bytes=-5', 'bytes 95-99/100', [95, 99]],
    ['bytes=98-99999', 'bytes 98-99/100', [98, 99]],
  ])('reads %s as %s', async (range, contentRange, [first, last]) => {
    const res = await fileResponse(storage, 'renditions/a.mp3',
      new Request('http://x', { headers: { range } }), HEAD)
    expect(res!.status).toBe(206)
    expect(res!.headers.get('content-range')).toBe(contentRange)
    const body = [...new Uint8Array(await res!.arrayBuffer())]
    expect(body).toEqual(Array.from({ length: last - first + 1 }, (_, i) => first + i))
  })

  // How the browser learns it may seek without refetching from zero - and a
  // Range header it cannot parse is served as a plain request, not failed.
  it.each([undefined, 'bytes=abc'])('serves the whole file for range %s, advertising ranges', async (range) => {
    const res = await fileResponse(storage, 'renditions/a.mp3',
      new Request('http://x', { headers: range ? { range } : undefined }), HEAD)
    expect(res!.status).toBe(200)
    expect(res!.headers.get('accept-ranges')).toBe('bytes')
    expect((await res!.arrayBuffer()).byteLength).toBe(100)
  })

  it('refuses a range that starts past the end with 416', async () => {
    const res = await fileResponse(storage, 'renditions/a.mp3',
      new Request('http://x', { headers: { range: 'bytes=500-' } }), HEAD)
    expect(res!.status).toBe(416)
    expect(res!.headers.get('content-range')).toBe('bytes */100')
  })
})
