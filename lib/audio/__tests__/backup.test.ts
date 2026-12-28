import { describe, it, expect } from 'vitest'
import {
  packBackup,
  readBackupHeader,
  backupDataOffset,
  planRestore,
  BackupFormatError,
  BackupMismatchError,
  type BackupHeader,
} from '../backup'

const part = (chunkId: string, byte: number, size: number) => ({
  chunkId,
  providerId: 'kokoro',
  voiceId: 'af_heart',
  durationMs: size * 10,
  bytes: new Blob([new Uint8Array(size).fill(byte)]),
})

describe('packBackup / readBackupHeader', () => {
  it('round-trips: the header reads back the same entries, and each one slices to its exact bytes', async () => {
    const parts = [part('a', 1, 100), part('b', 2, 250), part('c', 3, 40)]
    const blob = packBackup({ bookId: 'book-1', bookTitle: 'The Trial', createdAt: '2026-09-28T00:00:00.000Z' }, parts)

    const header = await readBackupHeader(blob)
    expect(header.format).toBe('audiobook-backup/1')
    expect(header.bookId).toBe('book-1')
    expect(header.bookTitle).toBe('The Trial')
    expect(header.entries.map((e) => e.chunkId)).toEqual(['a', 'b', 'c'])

    const dataStart = await backupDataOffset(blob)
    for (const [i, entry] of header.entries.entries()) {
      const start = dataStart + entry.offset
      const sliced = new Uint8Array(await blob.slice(start, start + entry.length).arrayBuffer())
      const original = new Uint8Array(await parts[i].bytes.arrayBuffer())
      expect(sliced).toEqual(original)
    }
  })

  // Regression: a file that is not a backup at all (wrong magic, or a
  // header length running past the end of the file) must be refused with
  // BackupFormatError, not throw whatever JSON.parse or an out-of-range
  // slice happens to throw - AudioBackup.tsx's "This file isn't an audio
  // backup" copy depends on catching this one class.
  it('refuses a file that is not a backup', async () => {
    await expect(readBackupHeader(new Blob(['not a backup file']))).rejects.toBeInstanceOf(BackupFormatError)
  })

  // Fix round 1, finding 4: a file truncated after packing (a download that
  // was cut short, a copy that didn't finish) used to read its header fine
  // and only fail later, silently, when AudioBackup.tsx sliced past the end
  // of the file and wrote a shorter-than-declared Blob into IndexedDB as if
  // it were the whole passage. The header's own declared entries must add
  // up to exactly the bytes actually present.
  it('refuses a backup file truncated after packing', async () => {
    const parts = [part('a', 1, 100), part('b', 2, 250)]
    const blob = packBackup({ bookId: 'book-1', bookTitle: 'The Trial', createdAt: '2026-09-28T00:00:00.000Z' }, parts)
    const truncated = blob.slice(0, blob.size - 50)
    await expect(readBackupHeader(truncated)).rejects.toBeInstanceOf(BackupFormatError)
  })
})

describe('planRestore', () => {
  const header = (entries: BackupHeader['entries']): BackupHeader => ({
    format: 'audiobook-backup/1',
    bookId: 'book-1',
    bookTitle: 'The Trial',
    createdAt: '2026-09-28T00:00:00.000Z',
    entries,
  })
  const entry = (chunkId: string, durationMs: number) => ({
    chunkId,
    providerId: 'kokoro',
    voiceId: 'af_heart',
    durationMs,
    offset: 0,
    length: 10,
  })

  it('refuses a backup packed for another book', () => {
    const h = header([entry('a', 100)])
    expect(() => planRestore(h, 'book-2', [{ chunkId: 'a', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 100 }]))
      .toThrow(BackupMismatchError)
  })

  it('skips an entry the server no longer lists for this book, and restores the rest', () => {
    // 'a' matches the server exactly; 'b' has no server row at all (never
    // generated here, or a book that regenerated since); 'c' exists on the
    // server but with a different duration (tampered, or regenerated with
    // different settings) - both 'b' and 'c' must be skipped, not restored.
    const h = header([entry('a', 100), entry('b', 200), entry('c', 300)])
    const server = [
      { chunkId: 'a', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 100 },
      { chunkId: 'c', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 999 },
    ]
    const plan = planRestore(h, 'book-1', server)
    expect(plan.restore.map((e) => e.chunkId)).toEqual(['a'])
    expect(plan.skipped).toBe(2)
  })
})
