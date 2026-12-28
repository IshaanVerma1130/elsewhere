import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalAudioStorage } from '../local'

let root: string
let storage: LocalAudioStorage

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'storage-'))
  storage = new LocalAudioStorage(root)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('LocalAudioStorage', () => {
  it('round-trips bytes', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    await storage.put('books/abc/0.mp3', bytes, 'audio/mpeg')
    expect(await storage.get('books/abc/0.mp3')).toEqual(bytes)
  })

  it('creates nested directories', async () => {
    await storage.put('books/abc/def/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    expect(await readdir(path.join(root, 'books', 'abc'))).toContain('def')
  })

  it('reports existence', async () => {
    expect(await storage.exists('books/abc/0.mp3')).toBe(false)
    await storage.put('books/abc/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    expect(await storage.exists('books/abc/0.mp3')).toBe(true)
  })

  it('deletes a key', async () => {
    await storage.put('books/abc/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    await storage.delete('books/abc/0.mp3')
    expect(await storage.exists('books/abc/0.mp3')).toBe(false)
  })

  it('ignores deleting a missing key', async () => {
    await expect(storage.delete('books/missing.mp3')).resolves.toBeUndefined()
  })

  it('returns an app route as the url', async () => {
    expect(await storage.url('books/abc/0.mp3')).toBe(
      '/api/audio/books%2Fabc%2F0.mp3',
    )
  })

  it('rejects path traversal', async () => {
    await expect(
      storage.put('../escape.mp3', new Uint8Array([1]), 'audio/mpeg'),
    ).rejects.toThrow(/invalid storage key/i)
    await expect(storage.get('books/../../etc/passwd')).rejects.toThrow(
      /invalid storage key/i,
    )
  })

  it('rejects absolute keys', async () => {
    await expect(storage.get('/etc/passwd')).rejects.toThrow(
      /invalid storage key/i,
    )
  })
})
