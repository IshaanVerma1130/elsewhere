/**
 * Backup and restore for a device book's audio (Task 16b).
 *
 * A device book's audio lives only in one browser's IndexedDB: clear that
 * browser's site data and it is gone, with no server copy to fall back on.
 * This is the escape hatch - a single `.abk` file the reader keeps
 * themselves, deliberately narrow so it cannot be misused. It holds no book
 * text (so it cannot stand in for the book itself), and restoring it writes
 * back only passages the server's own record of this book still lists -
 * never anything the reader did not already generate here.
 *
 * File layout: ASCII `ABBK1\n`, a 4-byte big-endian length of the header
 * that follows, the UTF-8 JSON header itself, then every part's MP3 bytes
 * concatenated in entry order. Each entry's `offset`/`length` are relative
 * to where that audio section BEGINS (the first entry starts at 0), not
 * absolute file positions - `backupDataOffset` below reads the ten bytes
 * that say where the section actually starts, once, and a caller adds that
 * to an entry's `offset` to slice its real bytes out of the file. Relative
 * offsets are what let `packBackup` build the header in one pass: an
 * absolute offset would have to already know its own header's serialized
 * byte length to compute, which is circular (and, worse, not even a fixed
 * point - shifting every offset by the header's length can change how many
 * decimal digits it prints, which changes the header's length again).
 * Concatenation is Blob-to-Blob throughout (`packBackup` never copies the
 * audio into one ArrayBuffer): a book is commonly 80-300MB, and the point
 * of a Blob is that the browser keeps that off the JS heap.
 */

const MAGIC = 'ABBK1\n'
const LENGTH_FIELD_BYTES = 4
const FORMAT = 'audiobook-backup/1' as const

export type BackupEntry = {
  chunkId: string
  providerId: string
  voiceId: string
  durationMs: number
  offset: number
  length: number
}

export type BackupHeader = {
  format: typeof FORMAT
  bookId: string
  bookTitle: string
  createdAt: string
  entries: BackupEntry[]
}

/** Thrown by `readBackupHeader` when the file is not a backup at all: a bad magic, a length past the end of the file, or JSON that fails to parse or does not shape up as a header. */
export class BackupFormatError extends Error {
  constructor() {
    super("This file isn’t an audio backup.")
    this.name = 'BackupFormatError'
  }
}

/** Thrown by `planRestore` when a backup names a different book than the one it was opened against. */
export class BackupMismatchError extends Error {
  constructor() {
    super('This backup is for a different book.')
    this.name = 'BackupMismatchError'
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

/**
 * Packs every held passage of a book into one downloadable file. Each
 * entry's `offset` is relative to the start of the audio section (the first
 * part is always 0) - see this module's own doc comment on why that, not an
 * absolute file position, is what keeps this a single pass with nothing to
 * measure twice.
 */
export function packBackup(
  header: { bookId: string; bookTitle: string; createdAt: string },
  parts: { chunkId: string; providerId: string; voiceId: string; durationMs: number; bytes: Blob }[],
): Blob {
  let offset = 0
  const entries: BackupEntry[] = parts.map((p) => {
    const entry: BackupEntry = {
      chunkId: p.chunkId,
      providerId: p.providerId,
      voiceId: p.voiceId,
      durationMs: p.durationMs,
      offset,
      length: p.bytes.size,
    }
    offset += p.bytes.size
    return entry
  })
  const fullHeader: BackupHeader = {
    format: FORMAT,
    bookId: header.bookId,
    bookTitle: header.bookTitle,
    createdAt: header.createdAt,
    entries,
  }
  const json = new TextEncoder().encode(JSON.stringify(fullHeader))

  const lengthField = new Uint8Array(LENGTH_FIELD_BYTES)
  new DataView(lengthField.buffer).setUint32(0, json.length, false)

  const magicBytes = new TextEncoder().encode(MAGIC)
  const blobParts: BlobPart[] = [magicBytes, lengthField, json, ...parts.map((p) => p.bytes)]
  return new Blob(blobParts, { type: 'application/octet-stream' })
}

/**
 * Reads the magic and length field only (ten bytes, whatever the file's
 * real size) and returns where the header's JSON - and, past it, where the
 * audio section - begins. Shared by `readBackupHeader` and
 * `backupDataOffset` so the two never disagree about the layout.
 */
async function readPrefix(file: Blob): Promise<{ headerStart: number; headerLen: number; dataStart: number }> {
  const magicBytes = new TextEncoder().encode(MAGIC)
  if (file.size < magicBytes.length + LENGTH_FIELD_BYTES) throw new BackupFormatError()

  const magicRead = new Uint8Array(await file.slice(0, magicBytes.length).arrayBuffer())
  if (!bytesEqual(magicRead, magicBytes)) throw new BackupFormatError()

  const headerStart = magicBytes.length + LENGTH_FIELD_BYTES
  const lengthBuf = new Uint8Array(await file.slice(magicBytes.length, headerStart).arrayBuffer())
  const headerLen = new DataView(lengthBuf.buffer).getUint32(0, false)
  const dataStart = headerStart + headerLen
  if (dataStart > file.size) throw new BackupFormatError()

  return { headerStart, headerLen, dataStart }
}

/**
 * Reads and validates a backup's header without touching the audio bytes
 * that follow it - cheap enough to run before committing to anything, even
 * against an 80-300MB file, since only the magic, the length field and the
 * header's own (kilobyte-scale) JSON are ever read.
 */
export async function readBackupHeader(file: Blob): Promise<BackupHeader> {
  const { headerStart, headerLen, dataStart } = await readPrefix(file)

  let parsed: unknown
  try {
    parsed = JSON.parse(await file.slice(headerStart, headerStart + headerLen).text())
  } catch {
    throw new BackupFormatError()
  }
  if (!isBackupHeader(parsed)) throw new BackupFormatError()

  // Fix round 1, finding 4: `readPrefix` only checked that the audio
  // section STARTS inside the file - a file truncated after packing (a
  // download cut short, an incomplete copy) still passes that, and would
  // otherwise read back a header claiming bytes that are not actually
  // there. AudioBackup.tsx would then slice past the end of the file and
  // write a shorter-than-declared Blob into IndexedDB as if it were the
  // whole passage - corrupt audio with nothing on screen to say so. Every
  // entry must fit inside the audio section that is actually present, and
  // together they must account for every byte of it exactly (a backup
  // with room left over after all declared entries is just as wrong as one
  // that runs past the end).
  const audioBytes = file.size - dataStart
  let totalEntryBytes = 0
  for (const entry of parsed.entries) {
    if (entry.offset < 0 || entry.length < 0 || entry.offset + entry.length > audioBytes) {
      throw new BackupFormatError()
    }
    totalEntryBytes += entry.length
  }
  if (totalEntryBytes !== audioBytes) throw new BackupFormatError()

  return parsed
}

/**
 * Where a backup's audio section begins - add this to any of its entries'
 * `offset` to get that passage's real position in the file. Kept separate
 * from `BackupHeader` itself (rather than folded into it) so that type
 * stays exactly the shape `packBackup` wrote into the file; a caller that
 * wants both calls this alongside `readBackupHeader`, and pays only ten
 * bytes for it either way.
 */
export async function backupDataOffset(file: Blob): Promise<number> {
  return (await readPrefix(file)).dataStart
}

function isBackupEntry(v: unknown): v is BackupEntry {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  return (
    typeof e.chunkId === 'string' &&
    typeof e.providerId === 'string' &&
    typeof e.voiceId === 'string' &&
    typeof e.durationMs === 'number' &&
    typeof e.offset === 'number' &&
    typeof e.length === 'number'
  )
}

function isBackupHeader(v: unknown): v is BackupHeader {
  if (!v || typeof v !== 'object') return false
  const h = v as Record<string, unknown>
  return (
    h.format === FORMAT &&
    typeof h.bookId === 'string' &&
    typeof h.bookTitle === 'string' &&
    typeof h.createdAt === 'string' &&
    Array.isArray(h.entries) &&
    h.entries.every(isBackupEntry)
  )
}

/** One (chunkId, providerId, voiceId) triple as a map key - the same compound identity `IndexedDbAudioStore` keys renditions by. */
function tripleKey(chunkId: string, providerId: string, voiceId: string): string {
  return [chunkId, providerId, voiceId].join('␟')
}

/**
 * Which of a backup's entries are safe to write back, matched against the
 * server's own record of this book's passages - never the backup's own say-
 * so. Refuses outright when the backup names a different book
 * (`BackupMismatchError`); otherwise restores only an entry whose triple the
 * server still lists with the SAME duration, and silently skips the rest -
 * a passage never generated here, one generated with different settings
 * since, or one a tampered file invented. Skipped entries are counted, not
 * named: there is nothing actionable to tell the reader about any one of
 * them beyond "some passages did not match."
 */
export function planRestore(
  header: BackupHeader,
  bookId: string,
  server: { chunkId: string; providerId: string; voiceId: string; durationMs: number }[],
): { restore: BackupEntry[]; skipped: number } {
  if (header.bookId !== bookId) throw new BackupMismatchError()

  const serverDurations = new Map(
    server.map((s) => [tripleKey(s.chunkId, s.providerId, s.voiceId), s.durationMs]),
  )

  const restore: BackupEntry[] = []
  let skipped = 0
  for (const entry of header.entries) {
    const known = serverDurations.get(tripleKey(entry.chunkId, entry.providerId, entry.voiceId))
    if (known === entry.durationMs) {
      restore.push(entry)
    } else {
      skipped += 1
    }
  }
  return { restore, skipped }
}
