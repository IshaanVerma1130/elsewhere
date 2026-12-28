# Browser Audio Storage and Export — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep generated audio in the user's browser instead of on the server, and give a finished audiobook a way out as a single MP3 with chapter markers.

**Architecture:** `browser` becomes a third storage kind beside `local` and `supabase`. Renditions keep their database row (for `durationMs`, which sizes the scrubber) but `storage_key` becomes nullable, meaning "bytes are not on the server". An IndexedDB store in the browser holds the bytes; the player resolves sources through an injected `resolveSrc` so its 380 lines of double-buffering logic never learn what a Blob is. Export assembles per-chunk MP3 frames into one file with a hand-built ID3v2.3 chapter tag.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript strict, Drizzle + postgres.js, vitest (node env; jsdom for `*.tsx`), `@breezystack/lamejs`, `fake-indexeddb` (new dev dependency).

**Spec:** `docs/superpowers/specs/2026-09-17-browser-audio-storage-and-export-design.md`

## Global Constraints

- **No new runtime dependencies.** `fake-indexeddb` is the only addition and is `devDependencies` only.
- **No paid dependency, no recurring spend.**
- Must work unchanged on Vercel and self-hosted on a Raspberry Pi.
- TypeScript strict. `npm run typecheck` must stay clean.
- All existing tests must stay green. Run `npm test` (vitest, `fileParallelism: false`).
- A `route.ts` may export **only** route handlers and Next's own config exports. Any other export passes `tsc` but fails the production build.
- Every route keeps its `requireUserId()` guard; `app/__tests__/auth-coverage.test.ts` enforces this.
- Errors are classified by **type** (`instanceof`), never by matching message text.
- All book/chunk/rendition queries stay scoped by `userId`. Another user's row is a **404, never a 403**.
- Encoder settings are fixed: 24 kHz, mono, `DEFAULT_KBPS = 64`, MPEG-2 Layer III, 576 samples/frame.
- TDD: write the failing test, watch it fail, implement minimally, watch it pass, commit.

## File Structure

**Created**

| File | Responsibility |
|---|---|
| `lib/audio/id3.ts` | Build an ID3v2.3 tag with `CTOC`/`CHAP` chapter frames. Pure, no I/O. |
| `lib/audio/export.ts` | Plan chapters from chunk durations, assemble the final Blob. Pure except the injected `bytesForChunk`. |
| `lib/audio/browser-store.ts` | `BrowserAudioStore` interface + IndexedDB implementation + in-memory fake for tests. |
| `hooks/useBlobUrls.ts` | Memoized, windowed `createObjectURL` cache. |
| `hooks/useAudioStore.ts` | Opens the store, reports unavailability, requests persistence. |
| `components/export/ExportButton.tsx` | Export trigger, progress, skipped-chunk warning. |
| `drizzle/0002_*.sql` | `storage_key` nullable. Generated, not hand-written. |

**Modified**

| File | Change |
|---|---|
| `lib/db/schema.ts` | `storageKey` loses `.notNull()`. |
| `lib/adapters/index.ts` | `browser` storage kind; `getAdapters()` returns `{ storage: null }`; Kokoro requirement. |
| `lib/pipeline/synthesize.ts` | `hit()` ignores null keys; `storeRendition` accepts `storage: null` and upserts. |
| `app/api/chunks/[id]/rendition/route.ts` | JSON `{ durationMs }` body instead of an MP3 body. |
| `lib/player/timeline.ts` | Add `overlayLocal`. |
| `lib/synthesis/browser-runner.ts` | Local skip, report-before-store, quota parking. |
| `hooks/useAudiobookPlayer.ts` | Accept an injected `resolveSrc`. |
| `app/books/[id]/page.tsx` | Wire store, overlay, resolver, export. |
| `components/synthesis/SynthesisPanel.tsx` | Unavailable-storage and out-of-space states. |
| `package.json` | `fake-indexeddb` devDependency. |
| `.env.example` | Document `AUDIO_STORAGE`. |

---

## Task 1: ID3v2.3 tag builder

**Files:**
- Create: `lib/audio/id3.ts`
- Test: `lib/audio/__tests__/id3.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export type Id3Chapter = {
    elementId: string
    title: string
    startMs: number
    endMs: number
    startByte: number
    endByte: number
  }
  export type Id3Meta = { title: string; author: string | null }
  export function buildId3Tag(meta: Id3Meta, chapters: Id3Chapter[]): Uint8Array
  export function countFalseSyncs(bytes: Uint8Array): number
  ```

**Background the implementer needs:**

An ID3v2.3 tag is `"ID3"`, version `3 0`, one flags byte, then a **syncsafe** 4-byte body length (7 bits per byte), then frames. Each frame is a 4-character id, a **plain big-endian uint32** size, two flag bytes, then the body. The header size is syncsafe and the frame sizes are not — mixing them produces a tag that players silently ignore, with no error anywhere. `lib/audio/mp3.ts:55` reads a syncsafe tag header correctly and is the reference.

A `CHAP` frame body is: element id (ISO-8859-1, NUL-terminated), start ms, end ms, start byte, end byte (four uint32), then nested frames — here a single `TIT2` with the chapter title. A `CTOC` body is: element id, NUL, one flags byte (`0x03` = top-level + ordered), a count byte, then each child element id NUL-terminated.

**Text encoding matters for a non-obvious reason.** A text frame starts with an encoding byte: `0x00` = ISO-8859-1, `0x01` = UTF-16 **with BOM**. The UTF-16**LE** BOM is `0xFF 0xFE`, and `0xFE & 0xE0 === 0xE0`, so an LE BOM is itself a byte pair that looks like an MPEG frame sync sitting inside our metadata. Use ISO-8859-1 when every code point is at most `0xFF`, otherwise UTF-16**BE** (BOM `0xFE 0xFF`).

**Known limitation to document in the file, not solve:** this reduces false syncs but cannot eliminate them in every case — a Latin-1 title containing `0xFF` immediately followed by a character in `0xE0`–`0xFF` still produces one. It is harmless to any parser that skips the tag by its declared size. The escape hatch, if a real player ever trips on it, is ID3v2.3 unsynchronisation. Do not implement unsynchronisation now.

- [ ] **Step 1: Write the failing test**

```ts
// lib/audio/__tests__/id3.test.ts
import { describe, it, expect } from 'vitest'
import { buildId3Tag, countFalseSyncs, type Id3Chapter } from '../id3'

const chapter = (over: Partial<Id3Chapter> & { elementId: string }): Id3Chapter => ({
  title: 'Chapter One', startMs: 0, endMs: 1000, startByte: 0, endByte: 100, ...over,
})

function syncsafeToInt(b: Uint8Array, at: number): number {
  return ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f)
}

describe('buildId3Tag', () => {
  it('writes an ID3v2.3 header whose syncsafe size covers the body exactly', () => {
    const tag = buildId3Tag({ title: 'Book', author: 'Author' }, [chapter({ elementId: 'ch0' })])
    expect(String.fromCharCode(tag[0], tag[1], tag[2])).toBe('ID3')
    expect(tag[3]).toBe(3)
    expect(tag[4]).toBe(0)
    expect(syncsafeToInt(tag, 6)).toBe(tag.length - 10)
  })

  it('writes frame sizes as plain uint32, not syncsafe', () => {
    // A frame body of 130 bytes has byte 0x82 set. Syncsafe encoding cannot
    // represent 0x82 in a single byte, so this asserts the two encodings are
    // not confused - the single most likely way to produce a tag that every
    // player silently ignores.
    const longTitle = 'x'.repeat(128) // + encoding byte + terminator = 130
    const tag = buildId3Tag({ title: longTitle, author: null }, [])
    const at = 10 // first frame starts right after the header
    expect(String.fromCharCode(...tag.slice(at, at + 4))).toBe('TIT2')
    const size = (tag[at + 4] << 24) | (tag[at + 5] << 16) | (tag[at + 6] << 8) | tag[at + 7]
    expect(size).toBe(130)
  })

  it('has the same length regardless of byte-offset values', () => {
    // This is what makes the two-pass construction in export.ts terminate.
    const meta = { title: 'Book', author: 'Author' }
    const zeroed = [chapter({ elementId: 'ch0', startByte: 0, endByte: 0 })]
    const real = [chapter({ elementId: 'ch0', startByte: 12345, endByte: 999999 })]
    expect(buildId3Tag(meta, real).length).toBe(buildId3Tag(meta, zeroed).length)
  })

  it('emits one CHAP per chapter and a CTOC listing them in order', () => {
    const tag = buildId3Tag({ title: 'Book', author: null }, [
      chapter({ elementId: 'ch0', title: 'One' }),
      chapter({ elementId: 'ch1', title: 'Two', startMs: 1000, endMs: 2000 }),
    ])
    const text = new TextDecoder('latin1').decode(tag)
    expect(text.match(/CHAP/g)).toHaveLength(2)
    expect(text.match(/CTOC/g)).toHaveLength(1)
    expect(text.indexOf('CTOC')).toBeLessThan(text.indexOf('CHAP'))
    expect(text).toContain('One')
    expect(text).toContain('Two')
  })

  it('uses ISO-8859-1 for representable text and UTF-16BE otherwise', () => {
    const latin = buildId3Tag({ title: 'Cafeé', author: null }, [])
    expect(latin[10 + 10]).toBe(0x00) // encoding byte of the first frame body

    const cjk = buildId3Tag({ title: '本', author: null }, [])
    expect(cjk[10 + 10]).toBe(0x01)
    expect(cjk[10 + 11]).toBe(0xfe) // BE BOM, never 0xFF-first
    expect(cjk[10 + 12]).toBe(0xff)
  })

  it('contains no false MPEG frame syncs for ordinary metadata', () => {
    // Measured: byte-offset fields set to 0xFFFFFFFF put 14 of these inside
    // the tag. Real offsets put zero. A player that recovers from a bad tag
    // by scanning for sync bytes would otherwise land inside our metadata.
    const tag = buildId3Tag({ title: 'A Book About Things', author: 'Jane Author' }, [
      chapter({ elementId: 'ch0', title: 'Opening', startByte: 1024, endByte: 204800 }),
      chapter({ elementId: 'ch1', title: 'Closing', startByte: 204800, endByte: 409600 }),
    ])
    expect(countFalseSyncs(tag)).toBe(0)
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/audio/__tests__/id3.test.ts`
Expected: FAIL — cannot resolve `../id3`.

- [ ] **Step 3: Implement**

```ts
// lib/audio/id3.ts

/**
 * An ID3v2.3 tag carrying CTOC/CHAP chapter frames, for the single-file
 * export. Hand-built rather than pulled from a library: the frames needed
 * here are a small, stable subset, and this project takes no new runtime
 * dependency for it.
 */

export type Id3Chapter = {
  elementId: string
  title: string
  startMs: number
  endMs: number
  startByte: number
  endByte: number
}

export type Id3Meta = { title: string; author: string | null }

const enc = (parts: (Uint8Array | number[])[]): Uint8Array => {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p instanceof Uint8Array ? p : new Uint8Array(p), at)
    at += p.length
  }
  return out
}

/** Big-endian uint32. Frame SIZES use this; the tag header size does not. */
const u32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]

/** Seven bits per byte, high bit always clear. Tag header size only. */
const syncsafe = (n: number): number[] => [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]

const latin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}

const isLatin1 = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return false
  return true
}

/**
 * UTF-16 BIG-endian, with the 0xFE 0xFF BOM.
 *
 * Deliberately not little-endian. The LE BOM is 0xFF 0xFE, and
 * (0xFE & 0xE0) === 0xE0, so an LE BOM is itself a byte pair that looks
 * exactly like an MPEG frame sync sitting inside our own metadata.
 */
const utf16be = (s: string): Uint8Array => {
  const out = new Uint8Array(2 + s.length * 2)
  out[0] = 0xfe
  out[1] = 0xff
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    out[2 + i * 2] = (c >>> 8) & 0xff
    out[3 + i * 2] = c & 0xff
  }
  return out
}

/** Encoding byte + bytes + terminator, per ID3v2.3's two allowed encodings. */
const encodedText = (s: string): Uint8Array =>
  isLatin1(s) ? enc([[0x00], latin1(s), [0x00]]) : enc([[0x01], utf16be(s), [0x00, 0x00]])

const frame = (id: string, body: Uint8Array): Uint8Array =>
  enc([latin1(id), u32(body.length), [0x00, 0x00], body])

const textFrame = (id: string, value: string): Uint8Array => frame(id, encodedText(value))

const chapFrame = (c: Id3Chapter): Uint8Array =>
  frame(
    'CHAP',
    enc([
      latin1(c.elementId), [0x00],
      u32(c.startMs), u32(c.endMs),
      // Real offsets, never 0xFFFFFFFF ("not present"). Measured: the
      // 0xFFFFFFFF form puts 14 false frame syncs inside a two-chapter tag;
      // real offsets put none, and we know every size because we assemble
      // the file ourselves.
      u32(c.startByte), u32(c.endByte),
      textFrame('TIT2', c.title),
    ]),
  )

const ctocFrame = (chapters: Id3Chapter[]): Uint8Array =>
  frame(
    'CTOC',
    enc([
      latin1('toc'), [0x00],
      [0x03], // top-level + ordered
      [chapters.length & 0xff],
      ...chapters.map((c) => enc([latin1(c.elementId), [0x00]])),
    ]),
  )

/**
 * Counts byte pairs that a frame scanner would mistake for an MPEG sync.
 *
 * Exported for tests. A tag with zero of these cannot mislead a player that
 * recovers from a malformed tag by hunting for the first sync word.
 */
export function countFalseSyncs(bytes: Uint8Array): number {
  let n = 0
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) n++
  }
  return n
}

/**
 * NOTE: this reduces false syncs but does not guarantee zero in every case.
 * A Latin-1 title containing 0xFF followed by a character in 0xE0-0xFF still
 * produces one. It is harmless to any parser that skips the tag by its
 * declared size. If a real player is ever observed tripping on it, the fix
 * is ID3v2.3 unsynchronisation, deliberately not implemented here.
 */
export function buildId3Tag(meta: Id3Meta, chapters: Id3Chapter[]): Uint8Array {
  const frames: Uint8Array[] = [textFrame('TIT2', meta.title)]
  if (meta.author) frames.push(textFrame('TPE1', meta.author))
  frames.push(textFrame('TALB', meta.title))
  if (chapters.length > 0) {
    frames.push(ctocFrame(chapters))
    for (const c of chapters) frames.push(chapFrame(c))
  }
  const body = enc(frames)
  return enc([latin1('ID3'), [3, 0], [0x00], syncsafe(body.length), body])
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx vitest run lib/audio/__tests__/id3.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck && git add lib/audio/id3.ts lib/audio/__tests__/id3.test.ts && git commit -m "feat: build ID3v2.3 chapter tags for export"
```

---

## Task 2: Export planning and assembly

**Files:**
- Create: `lib/audio/export.ts`
- Test: `lib/audio/__tests__/export.test.ts`

**Interfaces:**
- Consumes: `buildId3Tag`, `Id3Chapter`, `Id3Meta` from Task 1.
- Produces:
  ```ts
  export type ExportChunk = { chunkId: string; chapterId: string; durationMs: number }
  export type ExportChapterInput = { chapterId: string; title: string }
  export type BytesForChunk = (chunkId: string) => Promise<Blob | null>
  export type ExportPlan = {
    chapters: Id3Chapter[]
    includedChunkIds: string[]
    skippedChunkIds: string[]
    totalMs: number
  }
  export function planExport(args: {
    chunks: ExportChunk[]
    chapters: ExportChapterInput[]
    sizes: Map<string, number>
  }): ExportPlan
  export function assembleExport(args: {
    meta: Id3Meta
    plan: ExportPlan
    blobs: Map<string, Blob>
  }): Blob
  export function exportFilename(meta: Id3Meta): string
  ```

**Background:** `planExport` receives chunks already in playback order. A chunk is included only when `sizes` has an entry for it — that is the single definition of "we have the bytes". Chapter start/end milliseconds are cumulative sums of `durationMs` over **included** chunks only, so the markers describe the file that actually exists. Measured fact from the spec: summed per-chunk `durationMs` equals the walked duration of the concatenated file exactly, so no re-measurement is needed. Chapters that end up with no included chunks are dropped entirely rather than emitted as zero-length.

- [ ] **Step 1: Write the failing test**

```ts
// lib/audio/__tests__/export.test.ts
import { describe, it, expect } from 'vitest'
import { planExport, assembleExport, exportFilename, type ExportChunk } from '../export'
import { buildId3Tag } from '../id3'

const chunk = (id: string, chapterId: string, durationMs: number): ExportChunk =>
  ({ chunkId: id, chapterId, durationMs })

const chunks = [
  chunk('a', 'ch0', 2064), chunk('b', 'ch0', 1560),
  chunk('c', 'ch1', 3048), chunk('d', 'ch1', 864),
]
const chapters = [{ chapterId: 'ch0', title: 'One' }, { chapterId: 'ch1', title: 'Two' }]
const allSizes = new Map([['a', 100], ['b', 200], ['c', 300], ['d', 400]])

describe('planExport', () => {
  it('sums durations into cumulative chapter boundaries', () => {
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    expect(plan.chapters.map((c) => [c.startMs, c.endMs])).toEqual([[0, 3624], [3624, 7536]])
    expect(plan.totalMs).toBe(7536)
  })

  it('offsets bytes relative to the first audio byte', () => {
    // assembleExport shifts these past the tag once its length is known.
    // Chapter one covers a+b = 300 bytes.
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    expect(plan.chapters.map((c) => [c.startByte, c.endByte])).toEqual([[0, 300], [300, 1000]])
  })

  it('skips chunks with no bytes and keeps the remaining markers truthful', () => {
    const sizes = new Map([['a', 100], ['c', 300], ['d', 400]]) // 'b' missing
    const plan = planExport({ chunks, chapters, sizes })
    expect(plan.skippedChunkIds).toEqual(['b'])
    expect(plan.includedChunkIds).toEqual(['a', 'c', 'd'])
    // Chapter one is now just 'a'.
    expect(plan.chapters[0]).toMatchObject({ startMs: 0, endMs: 2064, startByte: 0, endByte: 100 })
    expect(plan.chapters[1]).toMatchObject({ startMs: 2064, endMs: 5976, startByte: 100, endByte: 800 })
  })

  it('drops a chapter with no included chunks rather than emitting a zero-length one', () => {
    const sizes = new Map([['c', 300], ['d', 400]]) // all of ch0 missing
    const plan = planExport({ chunks, chapters, sizes })
    expect(plan.chapters).toHaveLength(1)
    expect(plan.chapters[0].title).toBe('Two')
    expect(plan.chapters[0].startMs).toBe(0)
  })

  it('gives every chapter a distinct element id', () => {
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    const ids = plan.chapters.map((c) => c.elementId)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('assembleExport', () => {
  const meta = { title: 'A Book', author: 'Jane Author' }
  const blobs = new Map([
    ['a', new Blob([new Uint8Array(100)])], ['b', new Blob([new Uint8Array(200)])],
    ['c', new Blob([new Uint8Array(300)])], ['d', new Blob([new Uint8Array(400)])],
  ])

  it('produces a blob sized tag + every included chunk', () => {
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    const out = assembleExport({ meta, plan, blobs })
    const tagLength = buildId3Tag(meta, plan.chapters).length
    expect(out.size).toBe(tagLength + 1000)
    expect(out.type).toBe('audio/mpeg')
  })

  it('keeps the tag header size covering exactly the tag after shifting offsets', async () => {
    const plan = planExport({ chunks, chapters, sizes: allSizes })
    const out = assembleExport({ meta, plan, blobs })
    const bytes = new Uint8Array(await out.arrayBuffer())
    const tagLength = out.size - 1000
    const declared = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f)
    expect(declared + 10).toBe(tagLength)
  })
})

describe('exportFilename', () => {
  it('joins title and author, and tolerates a missing author', () => {
    expect(exportFilename({ title: 'A Book', author: 'Jane' })).toBe('A Book - Jane.mp3')
    expect(exportFilename({ title: 'A Book', author: null })).toBe('A Book.mp3')
  })

  it('strips characters that are illegal in filenames', () => {
    expect(exportFilename({ title: 'A/B: C', author: null })).toBe('A-B- C.mp3')
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/audio/__tests__/export.test.ts`
Expected: FAIL — cannot resolve `../export`.

- [ ] **Step 3: Implement**

```ts
// lib/audio/export.ts
import { buildId3Tag, type Id3Chapter, type Id3Meta } from './id3'

export type ExportChunk = { chunkId: string; chapterId: string; durationMs: number }
export type ExportChapterInput = { chapterId: string; title: string }

/** Resolves a chunk's stored MP3 bytes, or null when this device has none. */
export type BytesForChunk = (chunkId: string) => Promise<Blob | null>

export type ExportPlan = {
  chapters: Id3Chapter[]
  includedChunkIds: string[]
  skippedChunkIds: string[]
  totalMs: number
}

/**
 * Lays included chunks end to end and derives chapter boundaries from their
 * stored durations.
 *
 * Those durations are the ENCODED frame durations (see mp3DurationMs), and
 * MPEG frames concatenate exactly - four clips measuring 2064/1560/3048/864ms
 * individually walk to 7536ms once joined. So summing them is not an estimate;
 * it is the concatenated file's real playback time, and no re-measurement is
 * needed at export.
 *
 * Byte offsets are relative to the first audio byte. assembleExport shifts
 * them past the tag once the tag's length is known.
 */
export function planExport(args: {
  chunks: ExportChunk[]
  chapters: ExportChapterInput[]
  sizes: Map<string, number>
}): ExportPlan {
  const { chunks, chapters, sizes } = args
  const includedChunkIds: string[] = []
  const skippedChunkIds: string[] = []

  const titleOf = new Map(chapters.map((c) => [c.chapterId, c.title]))
  const out: Id3Chapter[] = []
  let ms = 0
  let bytes = 0
  let current: { chapterId: string; chapter: Id3Chapter } | null = null

  for (const c of chunks) {
    const size = sizes.get(c.chunkId)
    if (size === undefined) {
      skippedChunkIds.push(c.chunkId)
      continue
    }
    if (!current || current.chapterId !== c.chapterId) {
      current = {
        chapterId: c.chapterId,
        chapter: {
          // Indexed by position among chapters that actually made it in, so
          // ids stay dense and distinct even when chapters are dropped.
          elementId: `ch${out.length}`,
          title: titleOf.get(c.chapterId) ?? 'Chapter',
          startMs: ms, endMs: ms, startByte: bytes, endByte: bytes,
        },
      }
      out.push(current.chapter)
    }
    includedChunkIds.push(c.chunkId)
    ms += c.durationMs
    bytes += size
    current.chapter.endMs = ms
    current.chapter.endByte = bytes
  }

  return { chapters: out, includedChunkIds, skippedChunkIds, totalMs: ms }
}

/**
 * Concatenates the tag and every included chunk into one Blob.
 *
 * The Blob constructor takes Blobs directly, so the browser keeps the
 * disk-backed pieces on disk. A 300MB export never materializes 300MB of
 * Uint8Array in JS memory.
 *
 * The tag is built TWICE. Its chapter byte offsets have to include the tag's
 * own length, which looks circular but is not: every field is fixed-width, so
 * the tag is byte-identical whatever values it holds. The first pass measures,
 * the second pass is the real one, and the check below is what would catch a
 * future field becoming variable-width.
 */
export function assembleExport(args: {
  meta: Id3Meta
  plan: ExportPlan
  blobs: Map<string, Blob>
}): Blob {
  const { meta, plan, blobs } = args
  const probe = buildId3Tag(meta, plan.chapters)
  const shifted = plan.chapters.map((c) => ({
    ...c, startByte: c.startByte + probe.length, endByte: c.endByte + probe.length,
  }))
  const tag = buildId3Tag(meta, shifted)
  if (tag.length !== probe.length) {
    throw new Error(
      `ID3 tag length changed between passes (${probe.length} -> ${tag.length}); ` +
        'a variable-width field was introduced and byte offsets can no longer be trusted.',
    )
  }

  const parts: BlobPart[] = [tag]
  for (const id of plan.includedChunkIds) {
    const blob = blobs.get(id)
    if (blob) parts.push(blob)
  }
  return new Blob(parts, { type: 'audio/mpeg' })
}

export function exportFilename(meta: Id3Meta): string {
  const base = meta.author ? `${meta.title} - ${meta.author}` : meta.title
  // Replace what filesystems reject; keep spaces, which they do not.
  return `${base.replace(/[/\\?%*:|"<>]/g, '-')}.mp3`
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx vitest run lib/audio/__tests__/export.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck && git add lib/audio/export.ts lib/audio/__tests__/export.test.ts && git commit -m "feat: plan chapters and assemble a single-file export"
```

---

## Task 3: Export UI, reading from server storage

**Files:**
- Create: `components/export/ExportButton.tsx`
- Create: `components/export/__tests__/ExportButton.test.tsx`
- Modify: `app/books/[id]/page.tsx`

**Interfaces:**
- Consumes: `planExport`, `assembleExport`, `exportFilename`, `BytesForChunk`, `ExportPlan`, `ExportChunk`, `ExportChapterInput` (Task 2); `Id3Meta` (Task 1); `audioUrl` (`hooks/useAudiobookPlayer.ts:14`).
- Produces:
  ```ts
  export function ExportButton(props: {
    meta: Id3Meta
    chunks: ExportChunk[]
    chapters: ExportChapterInput[]
    bytesForChunk: BytesForChunk
  }): JSX.Element
  ```

**Background:** the button runs entirely client-side. It fetches each chunk's bytes through the injected `bytesForChunk`, so the same component serves both storage modes and Task 13 only has to swap the injected function. In server mode `bytesForChunk` is `fetch(audioUrl(...))` then `res.blob()`, returning null on a non-OK response so one missing file skips a chunk rather than failing the whole export.

Sequence: collect blobs with progress, then `planExport`, then — if anything was skipped — show the count and require a confirm, then `assembleExport`, `URL.createObjectURL`, anchor click, `revokeObjectURL`.

- [ ] **Step 1: Write the failing test**

```tsx
// components/export/__tests__/ExportButton.test.tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { ExportButton } from '../ExportButton'

const chunks = [
  { chunkId: 'a', chapterId: 'ch0', durationMs: 1000 },
  { chunkId: 'b', chapterId: 'ch0', durationMs: 2000 },
]
const chapters = [{ chapterId: 'ch0', title: 'One' }]
const meta = { title: 'A Book', author: 'Jane' }

let created: string[] = []
let revoked: string[] = []

beforeEach(() => {
  created = []
  revoked = []
  vi.stubGlobal('URL', {
    createObjectURL: () => { const u = `blob:${created.length}`; created.push(u); return u },
    revokeObjectURL: (u: string) => { revoked.push(u) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('ExportButton', () => {
  it('assembles every chunk and revokes the object URL afterwards', async () => {
    const bytesForChunk = vi.fn(async () => new Blob([new Uint8Array(10)]))
    render(<ExportButton meta={meta} chunks={chunks} chapters={chapters} bytesForChunk={bytesForChunk} />)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(bytesForChunk).toHaveBeenCalledTimes(2)
    // Held open, the assembled 300MB book would stay pinned in memory.
    await waitFor(() => expect(revoked).toEqual(created))
  })

  it('warns before exporting a book with missing chunks, and waits for confirmation', async () => {
    const bytesForChunk = vi.fn(async (id: string) => (id === 'b' ? null : new Blob([new Uint8Array(10)])))
    render(<ExportButton meta={meta} chunks={chunks} chapters={chapters} bytesForChunk={bytesForChunk} />)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByText(/1 of 2 chunks/i)).toBeInTheDocument()
    expect(created).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /export anyway/i }))
    await waitFor(() => expect(created).toHaveLength(1))
  })

  it('reports progress while collecting', async () => {
    let release: (v: Blob) => void = () => {}
    const bytesForChunk = vi.fn(() => new Promise<Blob>((r) => { release = r }))
    render(<ExportButton meta={meta} chunks={chunks} chapters={chapters} bytesForChunk={bytesForChunk} />)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByText(/0 of 2/i)).toBeInTheDocument()
    release(new Blob([new Uint8Array(10)]))
    await waitFor(() => expect(screen.getByText(/1 of 2/i)).toBeInTheDocument())
  })

  it('refuses when this device holds nothing at all', async () => {
    const bytesForChunk = vi.fn(async () => null)
    render(<ExportButton meta={meta} chunks={chunks} chapters={chapters} bytesForChunk={bytesForChunk} />)
    fireEvent.click(screen.getByRole('button', { name: /export/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/no audio/i)
    expect(created).toHaveLength(0)
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run components/export/__tests__/ExportButton.test.tsx`
Expected: FAIL — cannot resolve `../ExportButton`.

- [ ] **Step 3: Implement the component**

```tsx
// components/export/ExportButton.tsx
'use client'

import { useCallback, useState } from 'react'
import {
  planExport, assembleExport, exportFilename,
  type ExportChunk, type ExportChapterInput, type BytesForChunk, type ExportPlan,
} from '@/lib/audio/export'
import type { Id3Meta } from '@/lib/audio/id3'
import { clientLog } from '@/lib/log/client'

type Phase =
  | { kind: 'idle' }
  | { kind: 'collecting'; done: number; total: number }
  | { kind: 'confirm'; plan: ExportPlan; blobs: Map<string, Blob> }
  | { kind: 'failed'; message: string }

export function ExportButton(props: {
  meta: Id3Meta
  chunks: ExportChunk[]
  chapters: ExportChapterInput[]
  bytesForChunk: BytesForChunk
}) {
  const { meta, chunks, chapters, bytesForChunk } = props
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })

  const download = useCallback((plan: ExportPlan, blobs: Map<string, Blob>) => {
    const blob = assembleExport({ meta, plan, blobs })
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = exportFilename(meta)
      a.click()
      clientLog({
        level: 'info', event: 'export.completed',
        chunks: plan.includedChunkIds.length, skipped: plan.skippedChunkIds.length,
        bytes: blob.size, durationMs: plan.totalMs,
      })
    } finally {
      // Revoked immediately: the download has already been handed to the
      // browser, and holding the URL would pin the whole assembled book.
      URL.revokeObjectURL(url)
    }
    setPhase({ kind: 'idle' })
  }, [meta])

  const start = useCallback(async () => {
    setPhase({ kind: 'collecting', done: 0, total: chunks.length })
    const blobs = new Map<string, Blob>()
    const sizes = new Map<string, number>()
    try {
      let done = 0
      for (const c of chunks) {
        const blob = await bytesForChunk(c.chunkId)
        if (blob) {
          blobs.set(c.chunkId, blob)
          sizes.set(c.chunkId, blob.size)
        }
        done += 1
        setPhase({ kind: 'collecting', done, total: chunks.length })
      }
      const plan = planExport({ chunks, chapters, sizes })
      if (plan.includedChunkIds.length === 0) {
        setPhase({ kind: 'failed', message: 'No audio is available on this device yet.' })
        return
      }
      if (plan.skippedChunkIds.length > 0) {
        setPhase({ kind: 'confirm', plan, blobs })
        return
      }
      download(plan, blobs)
    } catch (err) {
      clientLog({
        level: 'error', event: 'export.failed',
        err: {
          name: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
        },
      })
      setPhase({ kind: 'failed', message: 'Export failed. See the log for details.' })
    }
  }, [chunks, chapters, bytesForChunk, download])

  if (phase.kind === 'collecting') {
    return <p aria-live="polite">Collecting audio — {phase.done} of {phase.total}</p>
  }
  if (phase.kind === 'confirm') {
    const missing = phase.plan.skippedChunkIds.length
    return (
      <div>
        <p>
          {chunks.length - missing} of {chunks.length} chunks have audio on this device.
          The rest will be skipped.
        </p>
        <button type="button" onClick={() => download(phase.plan, phase.blobs)}>Export anyway</button>
        <button type="button" onClick={() => setPhase({ kind: 'idle' })}>Cancel</button>
      </div>
    )
  }
  return (
    <div>
      <button type="button" onClick={start}>Export as MP3</button>
      {phase.kind === 'failed' && <p role="alert">{phase.message}</p>}
    </div>
  )
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx vitest run components/export/__tests__/ExportButton.test.tsx`
Expected: PASS, 4 tests.

- [ ] **Step 5: Wire it into the book page**

In `app/books/[id]/page.tsx`, build the props from data the page already holds and render `<ExportButton />` near the player controls:

```tsx
const exportChunks = entries.map((e) => ({
  chunkId: e.chunkId,
  chapterId: e.chapterId,
  // Same estimate buildTimeline uses, so an unmeasured chunk still gets a
  // sane marker rather than collapsing the chapter boundary onto its start.
  durationMs: e.durationMs ?? Math.round(e.textLength * MS_PER_CHAR),
}))

const bytesForChunk = useCallback(async (chunkId: string): Promise<Blob | null> => {
  const entry = entries.find((e) => e.chunkId === chunkId)
  if (!entry?.storageKey) return null
  const res = await fetch(audioUrl(entry.storageKey, entry.renditionId))
  // One missing file skips one chunk. Failing the whole export because a
  // single object 404'd would make a four-hour render unexportable.
  if (!res.ok) return null
  return res.blob()
}, [entries])
```

Chapter titles come from the same data `ChapterNav` already fetches; pass them as `{ chapterId, title }`.

- [ ] **Step 6: Run the full suite, typecheck, build, and commit**

```bash
npm test && npm run typecheck && npm run build:verify
git add components/export app/books && git commit -m "feat: export a book as one MP3 with chapter markers"
```

---

## Task 4: Make `storage_key` nullable

**Files:**
- Modify: `lib/db/schema.ts:182`
- Create: `drizzle/0002_*.sql` (generated)
- Test: `lib/db/__tests__/schema.test.ts`

**Interfaces:**
- Produces: `audioRenditions.storageKey` is `text | null` on both read and insert.

- [ ] **Step 1: Write the failing test**

```ts
// append to lib/db/__tests__/schema.test.ts
it('allows a rendition with no server storage key', () => {
  // NULL means "the bytes are not on the server" - a browser holds them. The
  // row still exists because durationMs is what sizes the scrubber, so even a
  // device with no audio renders correct slot widths instead of the
  // 18ms/char estimate.
  expect(audioRenditions.storageKey.notNull).toBe(false)
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/db/__tests__/schema.test.ts`
Expected: FAIL — `expected true to be false`.

- [ ] **Step 3: Change the column**

```ts
// lib/db/schema.ts:182
// NULL means the bytes are not on the server. In browser storage mode every
// rendition row looks like this: the row survives for its durationMs, which
// buildTimeline needs to size the slot, while the audio itself lives in the
// generating device's IndexedDB.
storageKey: text('storage_key'),
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/db/__tests__/schema.test.ts`
Expected: PASS.

- [ ] **Step 5: Generate and apply the migration**

```bash
npm run db:generate
```

Inspect the generated file. It must be exactly:

```sql
ALTER TABLE "audio_renditions" ALTER COLUMN "storage_key" DROP NOT NULL;
```

If drizzle-kit proposes dropping and recreating the column instead, discard it and hand-write that single statement — a recreate would delete every existing rendition row.

```bash
npm run db:migrate
```

Migrations do **not** run on deploy. Note in the PR that this is a manual step on every environment.

- [ ] **Step 6: Commit**

```bash
npm test && git add lib/db drizzle && git commit -m "feat: let a rendition exist without server-side bytes"
```

---

## Task 5: The `browser` storage kind

**Files:**
- Modify: `lib/adapters/index.ts` (lines 11, 50, 73-87)
- Modify: `.env.example`
- Test: `lib/adapters/__tests__/index.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type StorageKind = 'local' | 'supabase' | 'browser'
  export function selectStorageKind(env: StorageEnv): StorageKind
  export function getAdapters(): { storage: AudioStorage | null }
  export function __resetAdaptersForTest(): void
  ```

**Background:** `getAdapters()` memoizes on a module-level `cached`, so tests need `__resetAdaptersForTest()`. Putting it in `lib/adapters/index.ts` is fine — the build-time "route handlers only" restriction applies to `route.ts` files, not to library modules.

The Kokoro requirement is what makes "Gemini stays in the tree but is unused" enforced rather than hoped for: `GeminiTtsProvider` encodes MP3 bytes on the server (`lib/pipeline/synthesize.ts:203`) and writes them through `deps.storage.put` (`lib/pipeline/synthesize.ts:212`). With `storage === null` there is nowhere for them to go.

- [ ] **Step 1: Write the failing test**

```ts
// append to lib/adapters/__tests__/index.test.ts
describe('browser storage kind', () => {
  it('selects browser when AUDIO_STORAGE=browser', () => {
    expect(selectStorageKind({ AUDIO_STORAGE: 'browser', TTS_PROVIDER: 'kokoro' })).toBe('browser')
  })

  it('rejects browser combined with another backend', () => {
    expect(() => selectStorageKind({
      AUDIO_STORAGE: 'browser', LOCAL_STORAGE_DIR: './storage', TTS_PROVIDER: 'kokoro',
    })).toThrow(/not more than one/i)
  })

  it('rejects an unknown AUDIO_STORAGE value rather than ignoring it', () => {
    // Silently falling back would turn a typo into "no storage configured",
    // whose message points at the wrong variable entirely.
    expect(() => selectStorageKind({ AUDIO_STORAGE: 'brower' })).toThrow(/AUDIO_STORAGE/)
  })

  it('requires a browser TTS provider, because the server path has nowhere to write', () => {
    expect(() => selectStorageKind({ AUDIO_STORAGE: 'browser', TTS_PROVIDER: 'gemini' }))
      .toThrow(/kokoro/i)
  })

  it('allows mock, so tests are not forced through kokoro', () => {
    expect(selectStorageKind({ AUDIO_STORAGE: 'browser', TTS_PROVIDER: 'mock' })).toBe('browser')
  })

  it('returns a null storage so every call site must decide what to do', () => {
    __resetAdaptersForTest()
    process.env.AUDIO_STORAGE = 'browser'
    process.env.TTS_PROVIDER = 'kokoro'
    delete process.env.LOCAL_STORAGE_DIR
    expect(getAdapters().storage).toBeNull()
  })
})
```

Restore `process.env` in an `afterEach`, matching whatever the existing file already does.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: FAIL — `selectStorageKind` throws "No storage backend configured".

- [ ] **Step 3: Implement**

```ts
export type StorageKind = 'local' | 'supabase' | 'browser'

export function selectStorageKind(env: StorageEnv): StorageKind {
  const requested = env.AUDIO_STORAGE
  const hasLocal = Boolean(env.LOCAL_STORAGE_DIR)
  const hasSupabaseUrl = Boolean(env.SUPABASE_URL)
  const hasSupabaseKey = Boolean(env.SUPABASE_SERVICE_KEY)

  if (requested !== undefined && requested !== 'browser') {
    throw new Error(
      `Unknown AUDIO_STORAGE "${requested}". The only supported value is "browser"; ` +
        'filesystem and Supabase storage are selected by LOCAL_STORAGE_DIR and the SUPABASE_* pair.',
    )
  }
  if (requested === 'browser') {
    if (hasLocal || hasSupabaseUrl || hasSupabaseKey) {
      throw new Error(
        'Storage is configured for more than one backend. Set AUDIO_STORAGE=browser, ' +
          'LOCAL_STORAGE_DIR, or the SUPABASE_* pair - not more than one.',
      )
    }
    // Enforced rather than assumed. The Gemini provider synthesizes on the
    // SERVER and writes bytes through deps.storage.put; with storage null it
    // has nowhere to put them. Failing here, at boot, is what keeps that
    // combination from becoming a surprise 200 chunks into a four-hour book.
    const tts = selectTtsKind(env)
    if (tts !== 'kokoro' && tts !== 'mock') {
      throw new Error(
        `AUDIO_STORAGE=browser requires TTS_PROVIDER to be "kokoro" or "mock", not "${tts}". ` +
          'The gemini provider synthesizes on the server and has no browser store to write to.',
      )
    }
    return 'browser'
  }

  if (hasSupabaseUrl !== hasSupabaseKey) {
    throw new Error(
      'Supabase storage is partially configured. Set both SUPABASE_URL and SUPABASE_SERVICE_KEY, or neither.',
    )
  }
  if (hasLocal && hasSupabaseUrl) {
    throw new Error(
      'Storage is configured for both backends. Set LOCAL_STORAGE_DIR or the SUPABASE_* pair, not both.',
    )
  }
  if (hasSupabaseUrl) return 'supabase'
  if (hasLocal) return 'local'

  throw new Error(
    'No storage backend configured. Set AUDIO_STORAGE=browser to keep audio in the browser, ' +
      'LOCAL_STORAGE_DIR for filesystem storage, or SUPABASE_URL and SUPABASE_SERVICE_KEY for Supabase Storage.',
  )
}

let cached: { storage: AudioStorage | null } | null = null

/** Test-only: getAdapters memoizes, and env changes must be able to take effect. */
export function __resetAdaptersForTest(): void {
  cached = null
}

export function getAdapters(): { storage: AudioStorage | null } {
  if (cached) return cached

  const kind = selectStorageKind(process.env)
  if (kind === 'supabase') {
    throw new Error(
      'Supabase Storage is not implemented yet. Set LOCAL_STORAGE_DIR to use filesystem storage.',
    )
  }
  // A real null, not a null-object that throws when touched: `AudioStorage |
  // null` then propagates through every consumer and tsc --strict enumerates
  // the call sites that have to make a decision. The compiler does the audit.
  if (kind === 'browser') {
    cached = { storage: null }
    return cached
  }

  cached = { storage: new LocalAudioStorage(process.env.LOCAL_STORAGE_DIR!) }
  return cached
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: PASS.

- [ ] **Step 5: Document the variable**

In `.env.example`, replace the storage block:

```
# Storage: set exactly one group.
# AUDIO_STORAGE=browser keeps generated audio in the listener's browser
# (IndexedDB) and nothing on the server. It requires TTS_PROVIDER=kokoro.
# AUDIO_STORAGE=browser
LOCAL_STORAGE_DIR=./storage
# SUPABASE_URL=
```

Also add `NEXT_PUBLIC_AUDIO_STORAGE=browser` with a comment that the client needs its own copy, because server-only variables are not readable in the browser. Task 14 consumes it.

- [ ] **Step 6: Fix every consumer, typecheck, and commit**

`tsc` now flags each use of `getAdapters().storage`. Thread `AudioStorage | null` through — do **not** cast. Tasks 6 and 7 handle `storeRendition` and the rendition route. For the two routes that can do nothing useful without server bytes, return **503** with `{ error: 'This deployment stores audio in the browser' }`:

- `app/api/audio/[key]/route.ts`
- `app/api/chunks/[id]/synthesize/route.ts`

```bash
npm test && npm run typecheck && git add lib/adapters .env.example app/api && git commit -m "feat: add a browser storage kind that keeps nothing on the server"
```

---

## Task 6: `hit()` and `storeRendition` without server storage

**Files:**
- Modify: `lib/pipeline/synthesize.ts:104`, `lib/pipeline/synthesize.ts:405`
- Test: `lib/pipeline/__tests__/synthesize.test.ts`

**Interfaces:**
- Consumes: `AudioStorage | null` (Task 5).
- Produces:
  ```ts
  export async function storeRendition(
    userId: string, chunkId: string, providerId: string, voiceId: string,
    mp3: Uint8Array | null, reportedDurationMs: number,
    deps: { storage: AudioStorage | null },
  ): Promise<{ renditionId: string; durationMs: number; cached: boolean }>
  ```
  `mp3` is null exactly when `deps.storage` is null.

**Background — the bug this prevents.** `hit()` answers "already generated" from the database alone. In browser mode a row exists with `storage_key = NULL`. Without this change a second device calls `/prepare`, is told the audio exists, and skips **every chunk** — the same silent failure as a Vercel `/tmp` rendition, where the row outlived the file.

- [ ] **Step 1: Write the failing tests**

```ts
// in lib/pipeline/__tests__/synthesize.test.ts
describe('renditions without server bytes', () => {
  it('does not report a cache hit when the rendition has no storage key', async () => {
    // Otherwise a device holding no audio is told the chunk is done and skips
    // it forever, with the scrubber showing a gap it can never fill.
    const { chunkId } = await seedChunk()
    await db.insert(audioRenditions).values({
      chunkId, providerId: 'kokoro', voiceId: 'af_heart', storageKey: null, durationMs: 1234,
    })
    expect(await cachedRendition(userId, chunkId, 'kokoro', 'af_heart')).toBeNull()
  })

  it('still reports a cache hit when the bytes are on the server', async () => {
    const { chunkId } = await seedChunk()
    await db.insert(audioRenditions).values({
      chunkId, providerId: 'kokoro', voiceId: 'af_heart',
      storageKey: 'renditions/k.mp3', durationMs: 1234,
    })
    expect(await cachedRendition(userId, chunkId, 'kokoro', 'af_heart')).toMatchObject({ cached: true })
  })

  it('stores a null key and no bytes when storage is null', async () => {
    const { chunkId } = await seedChunk()
    const result = await storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 5000, { storage: null })
    expect(result.durationMs).toBe(5000)
    const [row] = await db.select().from(audioRenditions).where(eq(audioRenditions.chunkId, chunkId))
    expect(row.storageKey).toBeNull()
    expect(row.durationMs).toBe(5000)
  })

  it('upserts the duration when the same chunk is regenerated', async () => {
    // hit() no longer short-circuits, so the second call reaches the insert
    // and loses the unique race against its own earlier row. That recovery
    // must refresh the duration, not return the stale one as a cache hit -
    // the timeline is built from these numbers.
    const { chunkId } = await seedChunk()
    await storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 5000, { storage: null })
    const second = await storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 6200, { storage: null })
    expect(second.durationMs).toBe(6200)
    const rows = await db.select().from(audioRenditions).where(eq(audioRenditions.chunkId, chunkId))
    expect(rows).toHaveLength(1)
    expect(rows[0].durationMs).toBe(6200)
  })

  it('still rejects an invalid duration when storage is null', async () => {
    const { chunkId } = await seedChunk()
    await expect(
      storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 0, { storage: null }),
    ).rejects.toBeInstanceOf(RenditionValidationError)
  })

  it('rejects null bytes when the server is supposed to store them', async () => {
    const { chunkId } = await seedChunk()
    await expect(
      storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 5000, { storage: fakeStorage() }),
    ).rejects.toBeInstanceOf(RenditionValidationError)
  })
})
```

Reuse whatever fixture helpers the existing file already has in place of `seedChunk()` and `fakeStorage()`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: FAIL — the first returns a cache hit; the rest fail to typecheck or throw.

- [ ] **Step 3: Implement**

```ts
async function hit(
  chunk: { status: string }, chunkId: string, providerId: string, voiceId: string,
) {
  const existing = await findRendition(chunkId, providerId, voiceId)
  if (!existing) return null
  // A row with no storage key means the bytes live in some browser's
  // IndexedDB, which may not be THIS browser. Treating it as a cache hit is
  // how a second device ends up skipping every chunk of a book it cannot
  // play - the same failure as a /tmp rendition on Vercel, where the row
  // outlived the file. The client checks its own store before asking.
  if (existing.storageKey === null) return null
  if (chunk.status !== 'ready') {
    await db.update(chunks).set({ status: 'ready', errorMessage: null }).where(eq(chunks.id, chunkId))
  }
  return { renditionId: existing.id, durationMs: existing.durationMs, cached: true as const }
}
```

In `storeRendition`: widen the signature, guard validation, skip the write, and turn the unique-violation recovery into an upsert.

```ts
  // Validation runs before the cache check and before any write, and stays
  // outside the try/catch that marks a chunk failed.
  if (mp3 !== null) assertMp3(mp3)
  if (mp3 === null && deps.storage !== null) {
    throw new RenditionValidationError('Audio bytes are required when the server stores renditions')
  }
  // ... existing duration validation, unchanged ...

  try {
    let key: string | null = null
    if (deps.storage !== null && mp3 !== null) {
      key = renditionKey(chunkId, providerId, voiceId)
      await deps.storage.put(key, mp3, 'audio/mpeg')
    }

    let rendition: { id: string; durationMs: number }
    try {
      ;[rendition] = await db
        .insert(audioRenditions)
        .values({
          chunkId, providerId, voiceId,
          storageKey: key,
          durationMs: Math.round(reportedDurationMs),
        })
        .returning({ id: audioRenditions.id, durationMs: audioRenditions.durationMs })
    } catch (insertErr) {
      if (isUniqueViolation(insertErr)) {
        const winner = await findRendition(chunkId, providerId, voiceId)
        if (winner) {
          // An UPSERT, not a cache hit. hit() no longer short-circuits a null
          // key, so a regenerated chunk reaches this path against its own
          // earlier row - and the duration just measured is the current
          // truth. Returning the stale one would keep the timeline built from
          // audio that no longer exists.
          const next = Math.round(reportedDurationMs)
          if (winner.durationMs !== next || winner.storageKey !== key) {
            await db.update(audioRenditions)
              .set({ durationMs: next, storageKey: key })
              .where(eq(audioRenditions.id, winner.id))
          }
          await db.update(chunks).set({ status: 'ready', errorMessage: null }).where(eq(chunks.id, chunkId))
          await unparkBook(bookId)
          return { renditionId: winner.id, durationMs: next, cached: true }
        }
      }
      throw insertErr
    }
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `npx vitest run lib/pipeline/__tests__/synthesize.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck && git add lib/pipeline && git commit -m "fix: stop a null storage key reading as a cache hit"
```

---

## Task 7: The rendition route takes a duration, not bytes

**Files:**
- Modify: `app/api/chunks/[id]/rendition/route.ts`
- Test: `app/api/__tests__/rendition-route.test.ts` (create if absent)

**Interfaces:**
- Consumes: `storeRendition` (Task 6), `getAdapters` (Task 5).
- Produces: `POST /api/chunks/[id]/rendition?voice=<id>` accepts **either** an `audio/mpeg` body (server storage, unchanged) or `application/json` `{ durationMs }` (browser storage).

**Background:** keeping both shapes is what lets Task 3's export ship before the browser store exists, and keeps the Pi working afterwards. The branch is on `getAdapters().storage`, **not** on the request's content type — a client must not be able to choose to skip the upload on a server-storage deployment.

The route keeps `withRoute`, keeps `requireUserId()` (enforced by `app/__tests__/auth-coverage.test.ts`), and must export only `POST` (enforced by `app/__tests__/route-wrapping.test.ts`).

- [ ] **Step 1: Write the failing test**

```ts
it('accepts a JSON duration and stores no bytes when storage is null', async () => {
  __resetAdaptersForTest()
  process.env.AUDIO_STORAGE = 'browser'
  process.env.TTS_PROVIDER = 'kokoro'
  delete process.env.LOCAL_STORAGE_DIR

  const res = await POST(
    new Request(`http://t/api/chunks/${chunkId}/rendition?voice=af_heart`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ durationMs: 4321 }),
    }),
    { params: Promise.resolve({ id: chunkId }) },
  )
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({ durationMs: 4321 })
})

it('rejects a JSON body with a non-numeric duration', async () => {
  // Classified before it can reach the timeline, which is built by summing
  // these numbers across 448 chunks.
  const res = await POST(
    new Request(`http://t/api/chunks/${chunkId}/rendition?voice=af_heart`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ durationMs: 'soon' }),
    }),
    { params: Promise.resolve({ id: chunkId }) },
  )
  expect(res.status).toBe(400)
})

it('still enforces the byte cap when the server stores audio', async () => {
  __resetAdaptersForTest()
  process.env.LOCAL_STORAGE_DIR = './storage'
  delete process.env.AUDIO_STORAGE
  const res = await POST(
    new Request(`http://t/api/chunks/${chunkId}/rendition?voice=af_heart&duration=100`, {
      method: 'POST',
      headers: { 'content-type': 'audio/mpeg', 'content-length': String(MAX_RENDITION_BYTES + 1) },
      body: new Uint8Array(10),
    }),
    { params: Promise.resolve({ id: chunkId }) },
  )
  expect(res.status).toBe(413)
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/__tests__/rendition-route.test.ts`
Expected: FAIL — the JSON body is read as audio and rejected.

- [ ] **Step 3: Implement**

Insert after the `voiceId` validation and before the `content-length` check:

```ts
    const { storage } = getAdapters()

    // Browser-storage deployments never upload bytes: the client keeps them
    // and reports only how long they play. This skips the body cap, the 413
    // and the streaming read entirely - and with them any need to reason
    // about Vercel's 4.5MB request body limit.
    //
    // Branching on the configured storage, NOT on the request's content type:
    // a client must not be able to opt out of uploading on a deployment whose
    // server is supposed to hold the audio.
    if (storage === null) {
      let durationMs: number
      try {
        const body = (await request.json()) as { durationMs?: unknown }
        if (typeof body.durationMs !== 'number') {
          return NextResponse.json({ error: 'durationMs must be a number' }, { status: 400 })
        }
        durationMs = body.durationMs
      } catch {
        return NextResponse.json({ error: 'Could not read the request body' }, { status: 400 })
      }
      try {
        const result = await storeRendition(
          userId, id, ttsProviderId(), voiceId, null, durationMs, { storage },
        )
        return NextResponse.json(result)
      } catch (err) {
        if (err instanceof NotFoundError) {
          return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
        }
        if (err instanceof RenditionValidationError) {
          return NextResponse.json({ error: err.message }, { status: 400 })
        }
        log.log({
          level: 'error', event: 'http.request.failed', route: 'chunks.rendition', chunkId: id,
          err: err instanceof Error
            ? { name: err.name, message: err.message, stack: err.stack }
            : undefined,
        })
        return NextResponse.json({ error: 'Failed to store audio' }, { status: 500 })
      }
    }
```

Leave the existing byte path below unchanged, passing `{ storage }` through as before.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `npx vitest run app/api/__tests__/rendition-route.test.ts app/__tests__/auth-coverage.test.ts app/__tests__/route-wrapping.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck && npm run build:verify
git add app/api && git commit -m "feat: report a rendition duration without uploading its bytes"
```

---

## Task 8: The browser audio store

**Files:**
- Create: `lib/audio/browser-store.ts`
- Test: `lib/audio/__tests__/browser-store.test.ts`
- Modify: `package.json`

**Interfaces:**
- Produces:
  ```ts
  export type HeldRendition = {
    chunkId: string; bookId: string; providerId: string; voiceId: string
    durationMs: number; bytes: Blob
  }
  export interface BrowserAudioStore {
    put(r: HeldRendition): Promise<void>
    get(chunkId: string, providerId: string, voiceId: string): Promise<Blob | null>
    heldChunkIds(bookId: string, providerId: string, voiceId: string): Promise<Set<string>>
    heldBookIds(): Promise<Set<string>>
    deleteBook(bookId: string): Promise<void>
    usage(): Promise<{ usedBytes: number; quotaBytes: number } | null>
  }
  export class IndexedDbAudioStore implements BrowserAudioStore {
    static open(name?: string): Promise<IndexedDbAudioStore>
  }
  export class InMemoryAudioStore implements BrowserAudioStore {}
  export function openAudioStore(name?: string): Promise<BrowserAudioStore | null>
  ```
  `openAudioStore` resolves to null when IndexedDB is unavailable (private windows, blocked site data).

**Background:** `renditionKey()` is **not** reused — it lives in `lib/pipeline/synthesize.ts:39`, which imports `db`, and importing it client-side would pull postgres into the browser bundle. IndexedDB takes compound keys natively, so the slug/hash form buys nothing here.

Schema: database `audiobook-audio` v1, object store `renditions`, `keyPath: ['chunkId','providerId','voiceId']`, index `byBookVoice` on `['bookId','providerId','voiceId']`, index `byBook` on `bookId`.

Bytes are stored as a `Blob` so `createObjectURL` consumes them without a copy.

- [ ] **Step 1: Add the dev dependency and verify Blobs round-trip**

```bash
npm install --save-dev fake-indexeddb
```

Before writing anything else, confirm a `Blob` survives structured cloning through `fake-indexeddb` under vitest's **node** environment (`*.ts` tests do not get jsdom). This is the one assumption the task rests on: open a database, `put` a record holding `new Blob([new Uint8Array([1,2,3])])`, read it back, and assert the round-tripped value's `arrayBuffer()` has `byteLength` 3.

**If Blobs do not round-trip**, store an `ArrayBuffer` in IndexedDB instead and wrap it in a `Blob` on read. Nothing else in this plan changes: `get()` still returns `Blob | null`, so no consumer notices. Record which path you took in the file's header comment.

- [ ] **Step 2: Write the failing test**

```ts
// lib/audio/__tests__/browser-store.test.ts
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import {
  IndexedDbAudioStore, InMemoryAudioStore,
  type BrowserAudioStore, type HeldRendition,
} from '../browser-store'

const held = (over: Partial<HeldRendition> & { chunkId: string }): HeldRendition => ({
  bookId: 'b1', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000,
  bytes: new Blob([new Uint8Array([1, 2, 3])]), ...over,
})

// Both implementations must behave identically: the in-memory one is what
// every other test in this codebase injects, so any divergence would make
// those tests lie about the real thing.
describe.each([
  ['IndexedDbAudioStore', () => IndexedDbAudioStore.open(`test-${Math.random()}`)],
  ['InMemoryAudioStore', async () => new InMemoryAudioStore()],
])('%s', (_name, make) => {
  let store: BrowserAudioStore
  beforeEach(async () => { store = await make() })

  it('round-trips bytes under a compound key', async () => {
    await store.put(held({ chunkId: 'c1' }))
    const got = await store.get('c1', 'kokoro', 'af_heart')
    expect(got).not.toBeNull()
    expect((await got!.arrayBuffer()).byteLength).toBe(3)
  })

  it('keeps voices separate under the same chunk', async () => {
    await store.put(held({ chunkId: 'c1', voiceId: 'af_heart' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    expect(await store.get('c1', 'kokoro', 'af_heart')).not.toBeNull()
    expect(await store.get('c1', 'kokoro', 'am_adam')).not.toBeNull()
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1']))
  })

  it('returns null for a chunk it does not hold', async () => {
    expect(await store.get('nope', 'kokoro', 'af_heart')).toBeNull()
  })

  it('lists held chunk ids for one book and voice only', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c2' }))
    await store.put(held({ chunkId: 'c3', bookId: 'b2' }))
    await store.put(held({ chunkId: 'c4', voiceId: 'am_adam' }))
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1', 'c2']))
  })

  it('overwrites rather than duplicating when a chunk is regenerated', async () => {
    await store.put(held({ chunkId: 'c1', durationMs: 1000 }))
    await store.put(held({ chunkId: 'c1', durationMs: 2000, bytes: new Blob([new Uint8Array(9)]) }))
    expect(await store.heldChunkIds('b1', 'kokoro', 'af_heart')).toEqual(new Set(['c1']))
    expect((await (await store.get('c1', 'kokoro', 'af_heart'))!.arrayBuffer()).byteLength).toBe(9)
  })

  it('deletes every voice of a book, and leaves other books alone', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c1', voiceId: 'am_adam' }))
    await store.put(held({ chunkId: 'c9', bookId: 'b2' }))
    await store.deleteBook('b1')
    expect(await store.get('c1', 'kokoro', 'af_heart')).toBeNull()
    expect(await store.get('c1', 'kokoro', 'am_adam')).toBeNull()
    expect(await store.get('c9', 'kokoro', 'af_heart')).not.toBeNull()
  })

  it('lists the books it holds anything for', async () => {
    await store.put(held({ chunkId: 'c1' }))
    await store.put(held({ chunkId: 'c9', bookId: 'b2' }))
    expect(await store.heldBookIds()).toEqual(new Set(['b1', 'b2']))
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/audio/__tests__/browser-store.test.ts`
Expected: FAIL — cannot resolve `../browser-store`.

- [ ] **Step 4: Implement**

Write `lib/audio/browser-store.ts` with the interface above and both implementations. Key pieces:

```ts
const DB_NAME = 'audiobook-audio'
const STORE = 'renditions'
const VERSION = 1

// Not renditionKey() from lib/pipeline/synthesize.ts: that module imports
// `db`, so reusing it here would pull postgres into the browser bundle.
// IndexedDB takes compound keys natively, so the slug/hash form buys nothing.

function upgrade(db: IDBDatabase) {
  const os = db.createObjectStore(STORE, { keyPath: ['chunkId', 'providerId', 'voiceId'] })
  os.createIndex('byBookVoice', ['bookId', 'providerId', 'voiceId'], { unique: false })
  os.createIndex('byBook', 'bookId', { unique: false })
}

/** Promisify one IDBRequest. Every method below is built from this. */
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Resolves to null instead of throwing when IndexedDB is unavailable -
 * private windows and blocked site data both present this way. Callers
 * surface that ONCE, before a run starts, rather than discovering it 448
 * times four hours deep.
 */
export async function openAudioStore(name = DB_NAME): Promise<BrowserAudioStore | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    return await IndexedDbAudioStore.open(name)
  } catch {
    return null
  }
}
```

`heldChunkIds` reads `index('byBookVoice').getAllKeys(IDBKeyRange.only([bookId, providerId, voiceId]))` and maps each compound key's first element. `heldBookIds` walks `index('byBook')` keys into a Set. `deleteBook` opens a cursor on `byBook` and deletes each entry. `usage()` maps `navigator.storage.estimate()` to `{ usedBytes, quotaBytes }`, returning null when the API is absent. `InMemoryAudioStore` backs the same interface with a `Map` keyed on the three parts joined by a separator that cannot occur in an id.

- [ ] **Step 5: Run it and watch it pass**

Run: `npx vitest run lib/audio/__tests__/browser-store.test.ts`
Expected: PASS, 14 tests (7 behaviours across 2 implementations).

- [ ] **Step 6: Commit**

```bash
npm test && npm run typecheck && git add lib/audio package.json package-lock.json && git commit -m "feat: hold generated audio in the browser"
```

---

## Task 9: The runner skips locally and reports before storing

**Files:**
- Modify: `lib/synthesis/browser-runner.ts`
- Test: `lib/synthesis/__tests__/browser-runner.test.ts`

**Interfaces:**
- Consumes: `BrowserAudioStore`, `InMemoryAudioStore` (Task 8).
- Produces:
  ```ts
  export async function synthesizeBookInBrowser(opts: {
    chunkIds: string[]
    bookId: string
    voiceId: string
    provider: TtsProvider
    onEvent: (event: RunnerEvent) => void
    store?: BrowserAudioStore
    onStored?: (chunkId: string) => void
    signal?: AbortSignal
    fetchImpl?: typeof fetch
  }): Promise<void>
  ```
  `store` absent means server-storage mode, where behaviour is exactly as today.

**Background — why the order matters.** With a store, the per-chunk sequence is `/prepare`, synthesize, encode, `POST /rendition` with JSON, **then** `store.put`.

- *Store, then report*: a crash in between leaves bytes on disk with no server row. The next run's local check skips the chunk, the server never learns, and that slot renders as an ungenerated gap **forever**.
- *Report, then store*: a crash leaves a row with no bytes. The next run sees "not held", regenerates, and Task 6's upsert refreshes it.

One order is silently unrecoverable. The invariant is **held locally implies a row exists on the server**.

- [ ] **Step 1: Write the failing tests**

```ts
describe('browser storage mode', () => {
  it('skips chunks it already holds without calling prepare', async () => {
    const store = new InMemoryAudioStore()
    await store.put({
      chunkId: 'c1', bookId: 'b1', providerId: 'kokoro', voiceId: 'af_heart',
      durationMs: 1000, bytes: new Blob([new Uint8Array(3)]),
    })
    const fetchImpl = vi.fn(fakeFetch())
    const events: RunnerEvent[] = []
    await synthesizeBookInBrowser({
      chunkIds: ['c1', 'c2'], bookId: 'b1', voiceId: 'af_heart',
      provider: mockProvider(), onEvent: (e) => events.push(e), store, fetchImpl,
    })
    const prepared = fetchImpl.mock.calls.filter(([u]) => String(u).includes('/prepare'))
    expect(prepared.map(([u]) => String(u))).toEqual(['/api/chunks/c2/prepare'])
    // The skipped chunk still counts toward progress, or the bar would stall.
    expect(events.filter((e) => e.type === 'progress')).toHaveLength(2)
  })

  it('reads the held set once, not once per chunk', async () => {
    const store = new InMemoryAudioStore()
    const spy = vi.spyOn(store, 'heldChunkIds')
    await synthesizeBookInBrowser({
      chunkIds: ['c1', 'c2', 'c3'], bookId: 'b1', voiceId: 'af_heart',
      provider: mockProvider(), onEvent: () => {}, store, fetchImpl: fakeFetch(),
    })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('posts the duration as JSON and uploads no bytes', async () => {
    const fetchImpl = vi.fn(fakeFetch())
    await synthesizeBookInBrowser({
      chunkIds: ['c1'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: () => {}, store: new InMemoryAudioStore(), fetchImpl,
    })
    const [url, init] = fetchImpl.mock.calls.find(([u]) => String(u).includes('/rendition'))!
    expect(String(url)).not.toContain('duration=')
    expect((init as RequestInit).headers).toMatchObject({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String((init as RequestInit).body))).toHaveProperty('durationMs')
  })

  it('reports to the server BEFORE storing locally', async () => {
    // The opposite order is silently unrecoverable: bytes with no row are
    // skipped by the next run's local check, so the server never learns and
    // the slot stays an ungenerated gap forever.
    const order: string[] = []
    const store = new InMemoryAudioStore()
    vi.spyOn(store, 'put').mockImplementation(async () => { order.push('store') })
    const fetchImpl = vi.fn(async (u: RequestInfo | URL, i?: RequestInit) => {
      if (String(u).includes('/rendition')) order.push('report')
      return fakeFetch()(u, i)
    })
    await synthesizeBookInBrowser({
      chunkIds: ['c1'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: () => {}, store, fetchImpl,
    })
    expect(order).toEqual(['report', 'store'])
  })

  it('does not store when the server rejected the report', async () => {
    const store = new InMemoryAudioStore()
    const put = vi.spyOn(store, 'put')
    const fetchImpl = vi.fn(async (u: RequestInfo | URL, i?: RequestInit) =>
      String(u).includes('/rendition')
        ? new Response(JSON.stringify({ error: 'nope' }), { status: 500 })
        : fakeFetch()(u, i))
    await synthesizeBookInBrowser({
      chunkIds: ['c1'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: () => {}, store, fetchImpl,
    })
    expect(put).not.toHaveBeenCalled()
  })

  it('parks the run when the device is out of space', async () => {
    const store = new InMemoryAudioStore()
    vi.spyOn(store, 'put').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'))
    const events: RunnerEvent[] = []
    await synthesizeBookInBrowser({
      chunkIds: ['c1', 'c2', 'c3'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: (e) => events.push(e), store, fetchImpl: fakeFetch(),
    })
    // Parks rather than failing two more times.
    expect(events.at(-1)).toEqual({ type: 'quota' })
    expect(events.filter((e) => e.type === 'error')).toHaveLength(0)
  })

  it('notifies onStored so a cached blob URL can be invalidated', async () => {
    const onStored = vi.fn()
    await synthesizeBookInBrowser({
      chunkIds: ['c1'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: () => {}, store: new InMemoryAudioStore(), onStored, fetchImpl: fakeFetch(),
    })
    expect(onStored).toHaveBeenCalledWith('c1')
  })

  it('behaves exactly as today when no store is given', async () => {
    const fetchImpl = vi.fn(fakeFetch())
    await synthesizeBookInBrowser({
      chunkIds: ['c1'], bookId: 'b1', voiceId: 'af_heart', provider: mockProvider(),
      onEvent: () => {}, fetchImpl,
    })
    const [url, init] = fetchImpl.mock.calls.find(([u]) => String(u).includes('/rendition'))!
    expect(String(url)).toContain('duration=')
    expect((init as RequestInit).headers).toMatchObject({ 'Content-Type': 'audio/mpeg' })
  })
})
```

Build `fakeFetch()` and `mockProvider()` on whatever helpers the existing file already uses. `fakeFetch` answers `/prepare` with `{ cached: false, text: '...' }` and `/rendition` with `{ renditionId: 'r', durationMs: 1000, cached: false }`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/synthesis/__tests__/browser-runner.test.ts`
Expected: FAIL — `store` is not an accepted option.

- [ ] **Step 3: Implement**

```ts
  const { chunkIds, bookId, voiceId, provider, onEvent, signal, store, onStored } = opts
  // ...
  // Read ONCE. The set only grows by entries this loop itself adds, so 448
  // index reads during a run would buy nothing.
  //
  // provider.id, NOT a local constant: it has to be the same string the book
  // page queries the store with (its `providerId` prop, from ttsProviderId()).
  // KokoroTtsProvider.id is 'kokoro' and selectTtsKind returns 'kokoro', so
  // they agree - but if they ever drifted, the overlay would silently match
  // nothing and every held chunk would render as an ungenerated gap.
  const held = store ? await store.heldChunkIds(bookId, provider.id, voiceId) : new Set<string>()

  for (const chunkId of chunkIds) {
    // ... existing abort check ...

    // The server cannot answer this. In browser mode hit() never reports a
    // cache hit, precisely so a device lacking the bytes regenerates instead
    // of skipping. The local store is the only authority here.
    if (store && held.has(chunkId)) {
      done += 1
      onEvent({ type: 'progress', done, total })
      continue
    }
```

Inside the synthesis branch, replace the upload with a mode split, and add the store write after it:

```ts
        const uploadResponse = store
          ? await doFetch(`/api/chunks/${chunkId}/rendition?voice=${encodeURIComponent(voiceId)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ durationMs: ms }),
              signal,
            })
          : await doFetch(/* the existing audio/mpeg request, unchanged */)

        // ... existing 429 and !ok handling, unchanged ...

        // Only after the server has the row. Storing first would produce
        // bytes the server does not know about, which the next run skips and
        // therefore never repairs.
        if (store) {
          try {
            await store.put({
              chunkId, bookId, providerId: provider.id, voiceId, durationMs: ms,
              bytes: new Blob([mp3 as BlobPart], { type: 'audio/mpeg' }),
            })
            onStored?.(chunkId)
          } catch (err) {
            if (err instanceof DOMException && err.name === 'QuotaExceededError') {
              clientLog({ level: 'warn', event: 'store.quota.exhausted', chunkId })
              onEvent({ type: 'quota' })
              return
            }
            throw err
          }
        }
```

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run lib/synthesis/__tests__/browser-runner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck && git add lib/synthesis && git commit -m "feat: skip locally held chunks and report before storing"
```

---

## Task 10: `overlayLocal`

**Files:**
- Modify: `lib/player/timeline.ts`
- Test: `lib/player/__tests__/timeline.test.ts`

**Interfaces:**
- Produces: `export function overlayLocal(timeline: Timeline, heldChunkIds: Set<string>): Timeline`

**Background:** `generated` is read by `nextGeneratedIndex`, `seekTo`'s skip-over-gaps branch (`hooks/useAudiobookPlayer.ts:329`), the `ended` handler, and `Scrubber`. Flipping that one boolean corrects all of them at once — which is why this is a pure function over the finished timeline rather than a parameter threaded into `buildTimeline`.

- [ ] **Step 1: Write the failing test**

```ts
describe('overlayLocal', () => {
  it('marks locally held chunks generated without moving anything', () => {
    const t = buildTimeline([
      entry({ chunkIndex: 0, durationMs: 1000 }),
      entry({ chunkIndex: 1, durationMs: 2000 }),
    ])
    const o = overlayLocal(t, new Set(['c0']))
    expect(o.slots.map((s) => s.generated)).toEqual([true, false])
    expect(o.slots.map((s) => s.startMs)).toEqual(t.slots.map((s) => s.startMs))
    expect(o.totalMs).toBe(t.totalMs)
  })

  it('never un-marks a chunk the server already serves', () => {
    const t = buildTimeline([generated(0, 1000)])
    expect(overlayLocal(t, new Set()).slots[0].generated).toBe(true)
  })

  it('clears the failed flag for a chunk this device can actually play', () => {
    const t = buildTimeline([entry({ chunkIndex: 0, status: 'failed', durationMs: 1000 })])
    expect(t.slots[0].failed).toBe(true)
    expect(overlayLocal(t, new Set(['c0'])).slots[0].failed).toBe(false)
  })

  it('makes a held chunk reachable by nextGeneratedIndex', () => {
    const t = overlayLocal(
      buildTimeline([
        entry({ chunkIndex: 0, durationMs: 1000 }),
        entry({ chunkIndex: 1, durationMs: 1000 }),
      ]),
      new Set(['c1']),
    )
    expect(nextGeneratedIndex(t, 0)).toBe(1)
  })

  it('returns the same timeline when nothing is held', () => {
    const t = buildTimeline([entry({ chunkIndex: 0 })])
    expect(overlayLocal(t, new Set())).toBe(t)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/player/__tests__/timeline.test.ts`
Expected: FAIL — `overlayLocal` is not exported.

- [ ] **Step 3: Implement**

```ts
/**
 * Marks slots whose audio this device holds locally as generated.
 *
 * In browser-storage mode the manifest reports every rendition with a null
 * storageKey, so buildTimeline calls them all ungenerated - exactly right for
 * a device that does not hold them. This adds back what THIS device has.
 *
 * `generated` is the single boolean that nextGeneratedIndex, seekTo's
 * skip-over-gaps branch, the ended handler and the Scrubber all read, so
 * flipping it here corrects every one of them at once, and no component below
 * the book page needs to know browser storage exists.
 */
export function overlayLocal(timeline: Timeline, heldChunkIds: Set<string>): Timeline {
  if (heldChunkIds.size === 0) return timeline
  return {
    totalMs: timeline.totalMs,
    slots: timeline.slots.map((s) =>
      s.generated || !heldChunkIds.has(s.chunkId) ? s : { ...s, generated: true, failed: false },
    ),
  }
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/player/__tests__/timeline.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && git add lib/player && git commit -m "feat: mark locally held chunks as generated"
```

---

## Task 11: The blob-URL resolver

**Files:**
- Create: `hooks/useBlobUrls.ts`
- Test: `hooks/__tests__/useBlobUrls.test.tsx`

**Interfaces:**
- Consumes: `BrowserAudioStore`, `InMemoryAudioStore` (Task 8).
- Produces:
  ```ts
  export function useBlobUrls(args: {
    store: BrowserAudioStore | null
    providerId: string
    voiceId: string
    chunkIdAt: (chunkIndex: number) => string | null
    offsets: number[]   // chunk offsets to keep warm, e.g. [-1, 0, 1, 2]
    around: number      // current chunk index
  }): {
    resolveSrc: (chunkIndex: number) => string | null
    invalidate: (chunkId: string) => void
  }
  ```

**Background — the hazard this exists to avoid.** `createObjectURL` returns a **different string every call**. `useAudiobookPlayer` compares `src` strings as an identity check in four places, most importantly the stale-`timeupdate` guard at `hooks/useAudiobookPlayer.ts:239`. A fresh URL per call makes that comparison permanently unequal: every `timeupdate` is discarded and the scrubber freezes while audio plays — a symptom that looks nothing like its cause.

So: exactly one stable URL per `(chunkId, providerId, voiceId)`, memoized for as long as it is in use.

`resolveSrc` must stay **synchronous** because it is called inside an event handler. It returns null for a chunk not yet read; the element effect already handles null (`hooks/useAudiobookPlayer.ts:88`), and the state update re-runs it when the read lands.

The map lives in React **state**, not a ref — a ref mutation would not re-render, and the element effect would never pick up a URL that arrived asynchronously.

- [ ] **Step 1: Write the failing test**

```tsx
describe('useBlobUrls', () => {
  it('returns the same string for repeated calls', async () => {
    // A fresh URL per call breaks the src-identity comparisons in
    // useAudiobookPlayer - notably the stale-timeupdate guard, which would
    // then drop every event and freeze the scrubber during playback.
    const { result } = renderHook(() => useBlobUrls(args({ around: 0 })))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    expect(result.current.resolveSrc(0)).toBe(result.current.resolveSrc(0))
  })

  it('creates one object URL per chunk, not one per call', async () => {
    const { result } = renderHook(() => useBlobUrls(args({ around: 0 })))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    result.current.resolveSrc(0)
    result.current.resolveSrc(0)
    expect(created.filter((u) => u === result.current.resolveSrc(0))).toHaveLength(1)
  })

  it('returns null for a chunk outside the warm window, then fills it in', async () => {
    const { result, rerender } = renderHook((p: { around: number }) => useBlobUrls(args(p)), {
      initialProps: { around: 0 },
    })
    expect(result.current.resolveSrc(9)).toBeNull()
    rerender({ around: 9 })
    await waitFor(() => expect(result.current.resolveSrc(9)).not.toBeNull())
  })

  it('revokes URLs that fall out of the window', async () => {
    // Unbounded, 448 live object URLs pin the whole ~300MB book in memory
    // across a single listen.
    const { result, rerender } = renderHook((p: { around: number }) => useBlobUrls(args(p)), {
      initialProps: { around: 0 },
    })
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const first = result.current.resolveSrc(0)!
    rerender({ around: 20 })
    await waitFor(() => expect(revoked).toContain(first))
  })

  it('never revokes the chunk an element is about to play', async () => {
    const { result, rerender } = renderHook((p: { around: number }) => useBlobUrls(args(p)), {
      initialProps: { around: 0 },
    })
    await waitFor(() => expect(result.current.resolveSrc(1)).not.toBeNull())
    const next = result.current.resolveSrc(1)!
    rerender({ around: 1 })
    await waitFor(() => expect(result.current.resolveSrc(1)).toBe(next))
    expect(revoked).not.toContain(next)
  })

  it('drops and re-creates a URL when its chunk is regenerated', async () => {
    // The blob-mode twin of the ?v=renditionId bug: without this the element
    // keeps playing the previous render of a chunk forever.
    const { result } = renderHook(() => useBlobUrls(args({ around: 0 })))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const before = result.current.resolveSrc(0)!
    act(() => { result.current.invalidate('c0') })
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBe(before))
    expect(revoked).toContain(before)
  })

  it('revokes everything on unmount', async () => {
    const { result, unmount } = renderHook(() => useBlobUrls(args({ around: 0 })))
    await waitFor(() => expect(result.current.resolveSrc(0)).not.toBeNull())
    const url = result.current.resolveSrc(0)!
    unmount()
    expect(revoked).toContain(url)
  })

  it('returns null for every chunk when there is no store', () => {
    const { result } = renderHook(() => useBlobUrls({ ...args({ around: 0 }), store: null }))
    expect(result.current.resolveSrc(0)).toBeNull()
  })
})
```

Stub `URL.createObjectURL`/`revokeObjectURL` into `created`/`revoked` arrays exactly as Task 3's test does. `args()` builds a populated `InMemoryAudioStore`, `chunkIdAt: (i) => 'c' + i`, and `offsets: [-1, 0, 1, 2]`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run hooks/__tests__/useBlobUrls.test.tsx`
Expected: FAIL — cannot resolve `../useBlobUrls`.

- [ ] **Step 3: Implement**

Hold `Map<string, string>` (chunkId to object URL) in `useState`. An effect computes the wanted chunk ids from `around` plus `offsets`, reads any missing Blobs from the store, and commits **one** state update that adds the new URLs and removes out-of-window entries, revoking each removed one. Revoke everything in the unmount cleanup. `invalidate(chunkId)` revokes and drops that entry; the effect re-reads it on the next pass.

```ts
// Windowed, not unbounded. The eviction rule is "never revoke a URL either
// audio element currently names", which the current/next part of the window
// guarantees by construction - useAudiobookPlayer only ever loads `around`
// and the next generated chunk.
```

Guard every read against a stale effect run (a `cancelled` flag in the cleanup), or a slow read for chunk 3 can land after the user has already scrubbed to chunk 300 and re-add a URL the window no longer wants.

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run hooks/__tests__/useBlobUrls.test.tsx`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck && git add hooks && git commit -m "feat: memoize blob URLs in a window around the playhead"
```

---

## Task 12: Inject `resolveSrc` into the player

**Files:**
- Modify: `hooks/useAudiobookPlayer.ts` (lines 30, 44, 87, 137, 239)
- Modify: `app/books/[id]/page.tsx`
- Test: `hooks/__tests__/useAudiobookPlayer.test.tsx`

**Interfaces:**
- Consumes: `useBlobUrls` (Task 11), `overlayLocal` (Task 10).
- Produces:
  ```ts
  export type ResolveSrc = (chunkIndex: number) => string | null
  export function useAudiobookPlayer(timeline: Timeline, resolveSrc?: ResolveSrc): {
    currentRef: React.RefObject<HTMLAudioElement | null>
    nextRef: React.RefObject<HTMLAudioElement | null>
    globalMs: number
    seekTo: (globalMs: number) => void
  }
  ```
  Omitting `resolveSrc` keeps today's `/api/audio/...` behaviour, so the Pi and every existing test are unaffected.

**Background:** this is a **refactor with no behaviour change** in server mode. All four `src` comparisons keep working because both resolvers return a stable string per chunk. Do **not** change the double-buffer logic, the staleness guards, the seek tolerance, or the error recovery — every one of those carries a fixed bug in its comment.

- [ ] **Step 1: Write the failing test**

```tsx
it('uses an injected resolver for element sources', () => {
  const resolveSrc = vi.fn((i: number) => `blob:chunk-${i}`)
  const { result } = renderHook(() => useAudiobookPlayer(timeline, resolveSrc))
  expect(result.current.currentRef.current?.getAttribute('src')).toBe('blob:chunk-0')
})

it('falls back to the audio route when no resolver is given', () => {
  const { result } = renderHook(() => useAudiobookPlayer(timeline))
  expect(result.current.currentRef.current?.getAttribute('src')).toContain('/api/audio/')
})

it('does not discard timeupdate events when the resolver is stable', () => {
  // The regression this guards: a resolver minting a fresh URL per call makes
  // the staleness comparison permanently unequal, so every timeupdate is
  // dropped and the scrubber freezes while audio plays.
  const resolveSrc = (i: number) => `blob:chunk-${i}`
  const { result } = renderHook(() => useAudiobookPlayer(timeline, resolveSrc))
  const el = result.current.currentRef.current!
  Object.defineProperty(el, 'currentTime', { value: 2, writable: true })
  act(() => { el.dispatchEvent(new Event('timeupdate')) })
  expect(usePlayerStore.getState().offsetMs).toBe(2000)
})

it('still preloads the next chunk on the idle element', () => {
  const resolveSrc = (i: number) => `blob:chunk-${i}`
  const { result } = renderHook(() => useAudiobookPlayer(timeline, resolveSrc))
  expect(result.current.nextRef.current?.getAttribute('src')).toBe('blob:chunk-1')
})
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx`
Expected: FAIL — `useAudiobookPlayer` takes one argument.

- [ ] **Step 3: Implement**

```ts
export type ResolveSrc = (chunkIndex: number) => string | null

/** Today's behaviour: a URL against the audio route, versioned by rendition. */
function defaultResolveSrc(timeline: Timeline): ResolveSrc {
  return (chunkIndex) => {
    const slot = timeline.slots.find((s) => s.chunkIndex === chunkIndex)
    return slot?.generated && slot.storageKey ? audioUrl(slot.storageKey, slot.renditionId) : null
  }
}

export function useAudiobookPlayer(timeline: Timeline, resolveSrc?: ResolveSrc) {
  // Injected so this hook never learns what a Blob is. BOTH implementations
  // return a STABLE string per chunk, which is exactly what keeps the four
  // src-based identity comparisons below working - see hooks/useBlobUrls.ts
  // for why that is not a detail.
  const resolve = useMemo(() => resolveSrc ?? defaultResolveSrc(timeline), [resolveSrc, timeline])
```

Replace the three sites that build a URL — line 87, line 137, and the module-level `srcForChunk` called at line 239 — with `resolve(...)`, and add `resolve` to the dependency arrays of the effects that use it. Delete `srcForChunk`; `audioUrl` stays exported (the export button and tests use it).

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run hooks/__tests__/useAudiobookPlayer.test.tsx`
Expected: PASS, including every pre-existing test unchanged. If a pre-existing test changed behaviour, the refactor is wrong — revisit rather than editing the test.

- [ ] **Step 5: Wire the book page**

```tsx
const { store, unavailable } = useAudioStore(
  process.env.NEXT_PUBLIC_AUDIO_STORAGE === 'browser',
)
const held = useHeldChunkIds(store, bookId, providerId, voiceId)
const timeline = useMemo(() => overlayLocal(buildTimeline(entries), held), [entries, held])
const { resolveSrc, invalidate } = useBlobUrls({
  store, providerId, voiceId,
  chunkIdAt: (i) => timeline.slots.find((s) => s.chunkIndex === i)?.chunkId ?? null,
  offsets: [-1, 0, 1, 2],
  around: chunkIndex,
})
const player = useAudiobookPlayer(timeline, store ? resolveSrc : undefined)
```

Pass `invalidate` to the runner as `onStored`, and `unavailable` to `SynthesisPanel` (Task 14).

- [ ] **Step 6: Commit**

```bash
npm test && npm run typecheck && npm run build:verify
git add hooks app/books && git commit -m "feat: resolve chunk sources through an injected resolver"
```

---

## Task 13: Export from the browser store

**Files:**
- Modify: `app/books/[id]/page.tsx`
- Test: `components/export/__tests__/ExportButton.test.tsx`

**Interfaces:**
- Consumes: `BrowserAudioStore` (Task 8), `ExportButton` (Task 3).
- Produces: no new exports.

- [ ] **Step 1: Write the failing test**

```tsx
it('exports from a browser store without any network request', async () => {
  const store = new InMemoryAudioStore()
  for (const id of ['a', 'b']) {
    await store.put({
      chunkId: id, bookId: 'b1', providerId: 'kokoro', voiceId: 'af_heart',
      durationMs: 1000, bytes: new Blob([new Uint8Array(10)]),
    })
  }
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  const bytesForChunk = (id: string) => store.get(id, 'kokoro', 'af_heart')
  render(<ExportButton meta={meta} chunks={chunks} chapters={chapters} bytesForChunk={bytesForChunk} />)
  fireEvent.click(screen.getByRole('button', { name: /export/i }))
  await waitFor(() => expect(created).toHaveLength(1))
  // Asking the server for bytes it does not have would 404 every chunk.
  expect(fetchSpy).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/export/__tests__/ExportButton.test.tsx`
Expected: FAIL until the selection below exists (the component already supports it; this test pins the contract the page must satisfy).

- [ ] **Step 3: Implement the selection on the page**

```tsx
const bytesForChunk = useCallback(
  async (chunkId: string): Promise<Blob | null> => {
    // Browser mode never touches the network: the bytes are already here, and
    // asking the server for them would 404 every chunk.
    if (store) return store.get(chunkId, providerId, voiceId)
    const entry = entries.find((e) => e.chunkId === chunkId)
    if (!entry?.storageKey) return null
    const res = await fetch(audioUrl(entry.storageKey, entry.renditionId))
    return res.ok ? res.blob() : null
  },
  [store, entries, providerId, voiceId],
)
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run components/export`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npm test && npm run typecheck && git add app components && git commit -m "feat: export straight from the browser store"
```

---

## Task 14: Availability, persistence, and cleanup

**Files:**
- Create: `hooks/useAudioStore.ts`
- Test: `hooks/__tests__/useAudioStore.test.tsx`
- Modify: `components/synthesis/SynthesisPanel.tsx`
- Modify: the library page and the book-delete handler
- Test: `components/synthesis/__tests__/SynthesisPanel.test.tsx`

**Interfaces:**
- Consumes: `openAudioStore`, `BrowserAudioStore` (Task 8).
- Produces:
  ```ts
  export function useAudioStore(enabled: boolean): {
    store: BrowserAudioStore | null
    unavailable: boolean
  }
  export function useHeldChunkIds(
    store: BrowserAudioStore | null, bookId: string, providerId: string, voiceId: string,
  ): Set<string>
  ```
  `unavailable` is true only when browser storage is enabled **and** IndexedDB could not be opened.

**Background:** `enabled` comes from `NEXT_PUBLIC_AUDIO_STORAGE === 'browser'`, because the client cannot read server-only configuration.

- [ ] **Step 1: Write the failing tests**

```tsx
// hooks/__tests__/useAudioStore.test.tsx
it('reports unavailable when IndexedDB cannot be opened', async () => {
  vi.stubGlobal('indexedDB', undefined)
  const { result } = renderHook(() => useAudioStore(true))
  await waitFor(() => expect(result.current.unavailable).toBe(true))
  expect(result.current.store).toBeNull()
})

it('is not unavailable when browser storage is switched off', async () => {
  // A server-storage deployment has no business complaining about IndexedDB.
  vi.stubGlobal('indexedDB', undefined)
  const { result } = renderHook(() => useAudioStore(false))
  await waitFor(() => expect(result.current.unavailable).toBe(false))
})

it('requests persistent storage once, not on every render', async () => {
  const persist = vi.fn(async () => true)
  vi.stubGlobal('navigator', { storage: { persist, persisted: async () => false } })
  const { rerender } = renderHook(() => useAudioStore(true))
  rerender()
  rerender()
  await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
})
```

```tsx
// components/synthesis/__tests__/SynthesisPanel.test.tsx
it('refuses to start a run when this device cannot store audio', async () => {
  // Once, before the run - not 448 identical failures four hours deep.
  render(<SynthesisPanel {...props} storageUnavailable />)
  expect(screen.getByRole('alert')).toHaveTextContent(/cannot store audio/i)
  expect(screen.getByRole('button', { name: /generate/i })).toBeDisabled()
})

it('explains a park caused by disk space differently from an API quota park', () => {
  render(<SynthesisPanel {...props} parkedReason="storage" />)
  expect(screen.getByRole('alert')).toHaveTextContent(/out of space on this device/i)
  expect(screen.queryByText(/api quota/i)).not.toBeInTheDocument()
})
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run hooks/__tests__/useAudioStore.test.tsx components/synthesis`
Expected: FAIL.

- [ ] **Step 3: Implement the hooks**

`useAudioStore` calls `openAudioStore()` in an effect, sets `unavailable` when it resolves null **and** `enabled` is true, and calls `navigator.storage.persist()` once behind a ref guard, logging the outcome:

```ts
// Best-effort on every engine, and Safari deletes all script-writable
// storage after 7 days without a visit regardless. Export is the real
// mitigation; this is a hedge, and the UI says so plainly.
```

`useHeldChunkIds` reads the set on mount and whenever `bookId`, `providerId` or `voiceId` change, and exposes a refresh the runner's `onStored` can trigger.

- [ ] **Step 4: Implement the panel states**

In `SynthesisPanel`, disable Generate with a visible `role="alert"` when `storageUnavailable`, and give the `quota` park distinct copy when its cause was storage rather than the API.

- [ ] **Step 5: Run them and watch them pass**

Run: `npx vitest run hooks components/synthesis`
Expected: PASS.

- [ ] **Step 6: Delete a book's audio, and sweep orphans**

On a successful `DELETE /api/books/:id`, call `store.deleteBook(bookId)`. On library load, sweep:

```ts
// A book deleted on ANOTHER device leaves its blobs here forever. One index
// read against a leak that nothing else would ever surface.
const heldBooks = await store.heldBookIds()
for (const id of heldBooks) {
  if (!serverBookIds.has(id)) await store.deleteBook(id)
}
```

Test all three: deleting a book clears its blobs; a held book absent from the server list is swept; a held book still present is left alone.

- [ ] **Step 7: Final verification and commit**

```bash
npm run verify
git add . && git commit -m "feat: handle unavailable storage, persistence, and orphaned audio"
```

---

## Manual verification

Not coverable by unit tests, and required before calling this done:

1. Generate a short book end to end with `AUDIO_STORAGE=browser`. Confirm nothing appears under `./storage` and playback works.
2. Reload mid-run. The run resumes and skips held chunks without re-synthesizing them.
3. Open the same book in a second browser profile. Every chunk shows as ungenerated, the scrubber is correctly proportioned (not the 18 ms/char estimate), and pressing Generate regenerates rather than skipping.
4. Export, and confirm the total duration matches what the player reports.
5. **Drop the exported file into Apple Books and VLC and confirm the chapter list appears with correct titles and jump points.** This is the only real test of the tag; the unit tests only check self-consistency.
6. Play for several minutes and watch memory in the browser's task manager. It should stay flat, not climb toward 300 MB.
