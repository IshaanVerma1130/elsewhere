# Cloud Audio Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a reader keep each book's audio either in the cloud (1 GB per account, playable on any device) or in one browser, moving a book between them whole and safely, and move EPUB images out of Postgres onto disk.

**Architecture:** The server keeps a record of where every book's audio lives (`books.audio_home`) and admits cloud storage through reservations checked under a per-user lock. Browsers write every generated chunk locally first; an upload queue drains an IndexedDB outbox to the server, and a book changes home in one transaction once the destination holds every chunk. Files (audio and images) live under `LOCAL_STORAGE_DIR`, written atomically and streamed by byte range.

**Tech Stack:** Next.js 15 App Router, React 19, Drizzle + Postgres 17, IndexedDB, Web Locks, XMLHttpRequest (upload progress), zustand, Tailwind v4, Vitest (+ jsdom, fake-indexeddb where noted).

**Spec:** `docs/superpowers/specs/2026-09-24-cloud-audio-storage-design.md`

## Global Constraints

- Every book, chapter, chunk, rendition, image and reservation query is scoped by `userId`; another user's row answers **404, never 403**. `app/__tests__/auth-coverage.test.ts` must keep passing and covers every new route automatically.
- A `route.ts` exports only route handlers (and Next config exports). Helpers go in `lib/`.
- Migrations apply to **both** `DATABASE_URL` and `DATABASE_URL_TEST`. Drops and adds go in separate `drizzle-kit generate` runs.
- `.env` is never staged, committed or printed.
- Check exit codes; never pipe a command whose status matters. Use `npm run build:verify`, never bare `build`.
- Workflow: one branch per Part, off the latest `main`. Commit, run the checks, `git push -u origin <branch>`, **stop. Never open or merge a PR** — the owner does.
- Tests: few, each on a decision the code makes; mutate the code and watch each new test fail before keeping it.
- Limits: `LIMIT_BOOKS` 5 (exists), `LIMIT_CLOUD_AUDIO_BYTES` 1 GiB = `1073741824`, `LIMIT_DISK_FLOOR_BYTES` 10 GiB = `10737418240`.
- Estimate: **506 bytes per character** of spoken text, plus **15%**.
- Reservations expire **7 days** after their last upload.
- Motion: tokens in `app/globals.css` (`--ease-out`, 120/220/380/560/820 ms, `--shift`); exits faster than entrances; every travel multiplied by `--shift` (0 under reduced motion).
- Series colours keep their meanings: Cut = in progress, Ready = done, Reading = "this one", Failed = only failure.

## File map

| File | Responsibility |
|---|---|
| `lib/adapters/storage/types.ts` | `AudioStorage` gains `size()` and `read()` |
| `lib/adapters/storage/local.ts` | atomic `put`, `size`, ranged `read` |
| `lib/adapters/index.ts` | `getFileStorage()`; `AUDIO_STORAGE` retired in Part 3 |
| `lib/http/file-response.ts` | one ranged streaming response for audio and images |
| `lib/pipeline/ingest.ts` | images to disk; `deleteBook` removes image files |
| `scripts/move-images-to-disk.mts` | one-off backfill, re-runnable |
| `lib/limits.ts` | two new limits |
| `lib/storage/quota.ts` | usage, reserve, settle, cancel, estimate, disk floor |
| `lib/storage/home.ts` | device homes, move to device, rendition listing |
| `lib/pipeline/synthesize.ts` | `storeRendition` learns reservations and sizes |
| `lib/player/manifest.ts` | storage keys exposed only for cloud books |
| `app/api/storage/route.ts` | GET usage and per-book sizes |
| `app/api/books/[id]/reservation/route.ts` | POST reserve, DELETE cancel |
| `app/api/books/[id]/reservation/settle/route.ts` | POST settle / flip |
| `app/api/books/[id]/home/route.ts` | POST device home / move to device |
| `app/api/books/[id]/renditions/route.ts` | GET every rendition of a book, all voices |
| `lib/audio/browser-store.ts` | v2: `outbox` and `meta` stores |
| `lib/audio/device.ts` | device id and label |
| `lib/audio/transport.ts` | XHR upload with progress |
| `lib/audio/upload-queue.ts` | the queue |
| `lib/audio/moves.ts` | move to cloud, move to device |
| `stores/transferStore.ts` | what the UI shows about transfers |
| `components/storage/UploadQueueHost.tsx` | mounts the queue app-wide |
| `hooks/useAudioPresence.ts` | open-time check against the server |
| `scripts/storage-sweep.mts` | nightly sweep |
| `lib/storage/band.ts`, `lib/storage/roll.ts` | pure layout and scheduling for the UI |
| `components/storage/*` | band, home control, transfer panel, roll |
| `components/settings/CloudStorage.tsx` | settings section |

---

# Part 1 — Images to disk, and ranged reads

Branch: `refactor/files-on-disk`

### Task 1: Storage reads by range, writes atomically

**Files:**
- Modify: `lib/adapters/storage/types.ts`
- Modify: `lib/adapters/storage/local.ts`
- Create: `lib/http/file-response.ts`
- Modify: `app/api/audio/[key]/route.ts`
- Test: `lib/http/__tests__/file-response.test.ts`
- Modify (to satisfy the widened interface): `lib/pipeline/__tests__/synthesize.test.ts` (`failingStorage`)

**Interfaces:**
- Produces:
  - `AudioStorage.size(key: string): Promise<number | null>`
  - `AudioStorage.read(key: string, range?: { start: number; end: number }): ReadableStream<Uint8Array>`
  - `fileResponse(storage: AudioStorage, key: string, request: Request, headers: { contentType: string; cacheControl: string; extra?: Record<string, string> }): Promise<Response | null>` — `null` when the file does not exist.

- [ ] **Step 1: Write the failing test**

```ts
// lib/http/__tests__/file-response.test.ts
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

  it('refuses a range that starts past the end with 416', async () => {
    const res = await fileResponse(storage, 'renditions/a.mp3',
      new Request('http://x', { headers: { range: 'bytes=500-' } }), HEAD)
    expect(res!.status).toBe(416)
    expect(res!.headers.get('content-range')).toBe('bytes */100')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/http/__tests__/file-response.test.ts`
Expected: FAIL — cannot resolve `../file-response`.

- [ ] **Step 3: Widen the interface**

```ts
// lib/adapters/storage/types.ts
export interface AudioStorage {
  /** Atomic: a reader never sees a half-written object under `key`. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  url(key: string): Promise<string>
  /** The object's size in bytes, or null when there is no such object. */
  size(key: string): Promise<number | null>
  /** The bytes from `start` to `end` inclusive, or all of them. */
  read(key: string, range?: { start: number; end: number }): ReadableStream<Uint8Array>
}
```

- [ ] **Step 4: Implement in `LocalAudioStorage`**

Replace the imports and `put`, and add `size` and `read`:

```ts
import { mkdir, readFile, writeFile, unlink, access, rename, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { AudioStorage } from './types'

// ...KEY_PATTERN and assertSafeKey unchanged...

  async put(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const full = this.resolve(key)
    await mkdir(path.dirname(full), { recursive: true })
    // Written beside the final path's filesystem, then renamed into place:
    // rename is atomic on one filesystem, so a crash or a cut upload leaves a
    // stray file in .incoming (the nightly sweep removes it), never a
    // truncated file under a real key that playback would trust.
    const incoming = path.join(path.resolve(this.root), '.incoming')
    await mkdir(incoming, { recursive: true })
    const tmp = path.join(incoming, randomUUID())
    try {
      await writeFile(tmp, bytes)
      await rename(tmp, full)
    } catch (err) {
      await unlink(tmp).catch(() => {})
      throw err
    }
  }

  async size(key: string): Promise<number | null> {
    try {
      return (await stat(this.resolve(key))).size
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  read(key: string, range?: { start: number; end: number }): ReadableStream<Uint8Array> {
    const stream = createReadStream(this.resolve(key), range ? { start: range.start, end: range.end } : {})
    return Readable.toWeb(stream) as ReadableStream<Uint8Array>
  }
```

In `lib/pipeline/__tests__/synthesize.test.ts`, `failingStorage` gains:

```ts
    size: async () => null,
    read: () => new ReadableStream(),
```

- [ ] **Step 5: Write `fileResponse`**

```ts
// lib/http/file-response.ts
import type { AudioStorage } from '@/lib/adapters/storage/types'

/**
 * A stored file as an HTTP response, honouring Range.
 *
 * Range support is not a nicety for a media endpoint - without it every seek
 * refetches the whole file from byte zero (measured against a real 92s chunk:
 * playback sat at 0.00s through 25 seeks). And only the requested bytes are
 * read: the route this came from loaded the whole file into memory for every
 * Range request and sliced it afterwards.
 *
 * Returns null when the file does not exist, so the caller decides how a
 * miss is reported - both callers answer 404 and log, because by then the
 * caller owns a row that claims the file exists.
 */
export async function fileResponse(
  storage: AudioStorage,
  key: string,
  request: Request,
  headers: { contentType: string; cacheControl: string; extra?: Record<string, string> },
): Promise<Response | null> {
  const size = await storage.size(key)
  if (size === null) return null

  const base: Record<string, string> = {
    'content-type': headers.contentType,
    'accept-ranges': 'bytes',
    'cache-control': headers.cacheControl,
    ...headers.extra,
  }

  const range = request.headers.get('range')
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (match) {
    const hasStart = match[1] !== ''
    // `bytes=-500` means the LAST 500 bytes, not "up to 500".
    const start = hasStart ? Number(match[1]) : Math.max(0, size - Number(match[2]))
    const end = hasStart ? (match[2] === '' ? size - 1 : Number(match[2])) : size - 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
    const last = Math.min(end, size - 1)
    return new Response(storage.read(key, { start, end: last }), {
      status: 206,
      headers: { ...base, 'content-length': String(last - start + 1), 'content-range': `bytes ${start}-${last}/${size}` },
    })
  }

  return new Response(storage.read(key), { status: 200, headers: { ...base, 'content-length': String(size) } })
}
```

- [ ] **Step 6: Use it in the audio route**

In `app/api/audio/[key]/route.ts`, replace everything from `const bytes = await storage.get(storageKey)` to the final full-body `return` with:

```ts
      const res = await fileResponse(storage, storageKey, request, {
        contentType: 'audio/mpeg',
        cacheControl: 'private, max-age=31536000, immutable',
      })
      // The caller owns a row that says this file exists, so a missing file
      // is a real fault: thrown into the catch below, which logs it at error
      // and answers the same byte-identical 404.
      if (!res) throw new Error(`Stored audio is missing: ${storageKey}`)
      return res
```

Add `import { fileResponse } from '@/lib/http/file-response'`. Keep the long comment about Range support in `fileResponse` only.

- [ ] **Step 7: Run the tests**

Run: `npx vitest run lib/http app/api/__tests__/audio-route-diagnostics.test.ts lib/adapters`
Expected: PASS. Then `npm run typecheck` — expected exit 0.

- [ ] **Step 8: Commit**

```bash
git add lib/adapters/storage lib/http app/api/audio lib/pipeline/__tests__/synthesize.test.ts
git commit -m "refactor: stream stored files by range, write them atomically"
```

### Task 2: File storage on every deployment

**Files:**
- Modify: `lib/adapters/index.ts`
- Modify: `lib/adapters/__tests__/index.test.ts`
- Modify: `.github/workflows/ci.yml`, `.env.example`, `docker-compose.yml`

**Interfaces:**
- Produces: `getFileStorage(): AudioStorage` — throws at first call when `LOCAL_STORAGE_DIR` is unset.

Images need a disk even while audio is still browser-only, so file storage is separated from the audio mode here; Part 3 then retires the audio mode.

- [ ] **Step 1: Write the failing test** (append to `lib/adapters/__tests__/index.test.ts`)

```ts
  // Images live on disk whatever the audio mode is, so a browser-audio
  // deployment must be allowed a storage directory - it used to be refused
  // as "configured for more than one backend".
  it('accepts browser audio alongside a storage directory', () => {
    expect(selectStorageKind({ AUDIO_STORAGE: 'browser', LOCAL_STORAGE_DIR: '/data', TTS_PROVIDER: 'kokoro' })).toBe('browser')
  })
```

- [ ] **Step 2: Run it** — `npx vitest run lib/adapters/__tests__/index.test.ts` — expected FAIL with "Storage is configured for more than one backend".

- [ ] **Step 3: Implement**

In `selectStorageKind`, the `requested === 'browser'` branch checks only the Supabase pair:

```ts
  if (requested === 'browser') {
    if (hasSupabaseUrl || hasSupabaseKey) {
      throw new Error('Storage is configured for more than one backend. Set AUDIO_STORAGE=browser or the SUPABASE_* pair, not both.')
    }
```

Add, below `getAdapters`:

```ts
let fileStorage: AudioStorage | null = null

/**
 * Where files the server must keep live: book images now, and cloud audio.
 * Separate from getAdapters().storage, which answers the narrower question
 * "does this deployment keep audio on the server".
 */
export function getFileStorage(): AudioStorage {
  if (fileStorage) return fileStorage
  const dir = process.env.LOCAL_STORAGE_DIR
  if (!dir) {
    throw new Error('LOCAL_STORAGE_DIR is required: book images and cloud audio are stored under it.')
  }
  fileStorage = new LocalAudioStorage(dir)
  return fileStorage
}
```

`__resetAdaptersForTest` also sets `fileStorage = null`.

- [ ] **Step 4: Configuration**

- `.github/workflows/ci.yml`, beside `AUDIO_STORAGE: browser`: `LOCAL_STORAGE_DIR: ${{ runner.temp }}/storage`
- `.env.example`: uncomment nothing; replace the comment above `LOCAL_STORAGE_DIR=./storage` with "Required. Book images, and audio a reader stores in the cloud, live here."
- `docker-compose.yml`: confirm the app service has `LOCAL_STORAGE_DIR=/data/storage` and a named volume mounted at `/data/storage`; add them if absent.

- [ ] **Step 5: Run** `npx vitest run lib/adapters` — PASS; `npm run typecheck` — exit 0.

- [ ] **Step 6: Commit**

```bash
git add lib/adapters .github/workflows/ci.yml .env.example docker-compose.yml
git commit -m "chore: require a storage directory on every deployment"
```

### Task 3: Images on disk

**Files:**
- Modify: `lib/db/schema.ts` (`bookImages`)
- Create: migration via `npm run db:generate`
- Modify: `lib/pipeline/ingest.ts` (`addBookImage`, `getBookImage`, `deleteBook`)
- Modify: `app/api/images/[id]/route.ts`
- Test: `lib/pipeline/__tests__/ingest.test.ts`

**Interfaces:**
- Consumes: `getFileStorage()`, `fileResponse()`
- Produces: `imageKey(bookId: string, href: string, mediaType: string): string`; `getBookImage` returns `{ storageKey: string | null; bytes: Buffer | null; mediaType: string } | null`

- [ ] **Step 1: Schema.** In `bookImages`: `bytes: bytea('bytes')` (drop `.notNull()`), and add `storageKey: text('storage_key')`. Update the "Raw bytes in Postgres" comment above `bytea` to say images now live on disk under `LOCAL_STORAGE_DIR/images`, that `bytes` survives only until `scripts/move-images-to-disk.mts` has run everywhere, and why (78% of the database; every backup).

- [ ] **Step 2: Generate and apply to both databases**

```bash
npm run db:generate
npm run db:migrate
set -a && . ./.env && set +a && DATABASE_URL="$DATABASE_URL_TEST" npx drizzle-kit migrate
```

Expected: one new SQL file altering `book_images`; both migrates exit 0.

- [ ] **Step 3: Write the failing test** (in the existing `addBookImage` describe block of `ingest.test.ts`; set `process.env.LOCAL_STORAGE_DIR` to a `mkdtemp` directory in `beforeAll` and call `__resetAdaptersForTest()`)

```ts
  // Images were bytea in Postgres: 78% of the development database, and
  // every nightly dump carried them. They go to disk; the row keeps a key.
  it('stores the picture on disk, not in the row', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const { id } = await ingest.addBookImage(userId, bookId, { href: 'OEBPS/a.png', mediaType: 'image/png', bytes: png })
    const [row] = await db.select().from(schema.bookImages).where(eq(schema.bookImages.id, id))
    expect(row.bytes).toBeNull()
    expect(row.storageKey).toMatch(/^images\//)
    expect(new Uint8Array(await getFileStorage().get(row.storageKey!))).toEqual(png)
  })
```

- [ ] **Step 4: Run it** — `npx vitest run lib/pipeline/__tests__/ingest.test.ts -t "on disk"` — expected FAIL (`row.bytes` is not null).

- [ ] **Step 5: Implement in `ingest.ts`**

```ts
const IMAGE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
}

/**
 * One file per (book, href), so a retried upload overwrites rather than
 * piling up copies. Hashed because an href is an arbitrary path from inside
 * the EPUB, and assertSafeKey accepts no dots but the extension's.
 */
export function imageKey(bookId: string, href: string, mediaType: string): string {
  const hash = createHash('sha256').update(href).digest('hex').slice(0, 16)
  return `images/${bookId}/${hash}.${IMAGE_EXT[mediaType] ?? 'bin'}`
}
```

In `addBookImage`, after validation:

```ts
  const storageKey = imageKey(bookId, image.href, image.mediaType)
  await getFileStorage().put(storageKey, image.bytes, image.mediaType)

  const [row] = await db
    .insert(bookImages)
    .values({ bookId, href: image.href, mediaType: image.mediaType, bytes: null, storageKey,
      byteLength: image.bytes.byteLength, isCover: image.isCover ?? false })
    .onConflictDoUpdate({
      target: [bookImages.bookId, bookImages.href],
      set: { bytes: null, storageKey, byteLength: image.bytes.byteLength,
        mediaType: image.mediaType, isCover: image.isCover ?? false },
    })
    .returning({ id: bookImages.id })
```

`getBookImage` selects `storageKey` as well as `bytes` and `mediaType`.

`deleteBook`: collect image keys before the cascade, beside the audio keys:

```ts
  const images = await db
    .select({ storageKey: bookImages.storageKey })
    .from(bookImages)
    .where(eq(bookImages.bookId, bookId))
```

and after the audio loop, delete each non-null `storageKey` through `getFileStorage().delete`, with the same best-effort `warn` log (`event: 'book.image.delete.failed'`). Add `import { createHash } from 'node:crypto'` and `getFileStorage` to the imports.

- [ ] **Step 6: Serve from disk.** In `app/api/images/[id]/route.ts`, after the `!image` 404:

```ts
      const headers = {
        contentType: image.mediaType,
        cacheControl: 'private, max-age=31536000, immutable',
        extra: { 'x-content-type-options': 'nosniff' },
      }
      if (image.storageKey) {
        const res = await fileResponse(getFileStorage(), image.storageKey, request, headers)
        if (!res) throw new Error(`Stored image is missing: ${image.storageKey}`)
        return res
      }
      // Rows written before images moved to disk, until the backfill has run.
      return new NextResponse(new Uint8Array(image.bytes!), {
        status: 200,
        headers: { 'content-type': image.mediaType, 'content-length': String(image.bytes!.byteLength),
          'cache-control': headers.cacheControl, 'x-content-type-options': 'nosniff' },
      })
```

Rename the handler's `_request` to `request`. Keep the existing comments on immutability and `nosniff`.

- [ ] **Step 7: Run** `npx vitest run lib/pipeline/__tests__/ingest.test.ts` — PASS. `npm run typecheck` — exit 0.

- [ ] **Step 8: Commit**

```bash
git add lib/db/schema.ts drizzle lib/pipeline/ingest.ts lib/pipeline/__tests__/ingest.test.ts app/api/images
git commit -m "refactor: store book images on disk instead of in postgres"
```

### Task 4: Backfill existing images, then drop the column

**Files:**
- Create: `scripts/move-images-to-disk.mts`
- Modify: `lib/db/schema.ts`, `lib/pipeline/ingest.ts`, `app/api/images/[id]/route.ts` (after the backfill)

- [ ] **Step 1: Write the script**

```ts
// scripts/move-images-to-disk.mts
// Moves every image still held as bytea onto disk. Safe to re-run: it only
// touches rows whose bytes are still in Postgres.
//   npx tsx scripts/move-images-to-disk.mts
//   DATABASE_URL="$DATABASE_URL_TEST" npx tsx scripts/move-images-to-disk.mts
import { eq, isNotNull } from 'drizzle-orm'

process.loadEnvFile?.('.env')
const { db } = await import('../lib/db')
const { bookImages } = await import('../lib/db/schema')
const { getFileStorage } = await import('../lib/adapters')
const { imageKey } = await import('../lib/pipeline/ingest')

const storage = getFileStorage()
let moved = 0
for (;;) {
  const batch = await db.select().from(bookImages).where(isNotNull(bookImages.bytes)).limit(50)
  if (batch.length === 0) break
  for (const row of batch) {
    const key = imageKey(row.bookId, row.href, row.mediaType)
    await storage.put(key, new Uint8Array(row.bytes!), row.mediaType)
    await db.update(bookImages).set({ storageKey: key, bytes: null }).where(eq(bookImages.id, row.id))
    moved++
  }
}
console.log(`moved ${moved} images to disk`)
process.exit(0)
```

Note: `process.loadEnvFile` does not override a variable already set, so the `DATABASE_URL=… npx tsx` form targets the test database.

- [ ] **Step 2: Run against both databases**

```bash
npx tsx scripts/move-images-to-disk.mts
set -a && . ./.env && set +a && DATABASE_URL="$DATABASE_URL_TEST" npx tsx scripts/move-images-to-disk.mts
```

Expected: `moved 941 images to disk` (development), then a count for test; each exits 0. Open a book with illustrations in Chrome and confirm the images still render.

- [ ] **Step 3: Drop `bytes`.** Remove the `bytes` column and the `bytea` custom type from `schema.ts`; remove `bytes` from `getBookImage` and the fallback branch in the images route; `npm run db:generate` (a separate run from Task 3's), then migrate both databases as in Task 3 Step 2.

- [ ] **Step 4: Verify** — `npm test` (full suite: the schema is shared infrastructure) and `npm run build:verify`; both exit 0.

- [ ] **Step 5: Commit and push**

```bash
git add scripts/move-images-to-disk.mts lib/db/schema.ts drizzle lib/pipeline/ingest.ts app/api/images
git commit -m "chore: backfill images to disk and drop the bytea column"
git push -u origin refactor/files-on-disk
```

---

# Part 2 — Limits, reservations, the storage record

Branch: `feat/cloud-storage-record`

### Task 5: Schema

**Files:**
- Modify: `lib/db/schema.ts`
- Create: migration

- [ ] **Step 1: Add to `books`**

```ts
    /**
     * Where this book's audio lives: one place, never two. Null until the
     * first run chooses. Changes only as a whole book - see
     * lib/storage/quota.ts settleReservation and lib/storage/home.ts.
     */
    audioHome: text('audio_home').$type<'cloud' | 'device'>(),
    audioDeviceId: text('audio_device_id'),
    audioDeviceLabel: text('audio_device_label'),
```

- [ ] **Step 2: Add the reservations table** (above `audioRenditions`, which references it)

```ts
/**
 * Cloud space promised to one book before its bytes arrive, so a move or a
 * run is admitted whole or not at all, and two can never both claim the
 * same free space. One per book.
 */
export const storageReservations = pgTable('storage_reservations', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: text('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }).unique(),
  kind: text('kind').$type<'move-to-cloud' | 'generate-to-cloud'>().notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  deviceId: text('device_id').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})
```

- [ ] **Step 3: Add to `audioRenditions`**

```ts
    /** Bytes on the server; null whenever storageKey is null. */
    sizeBytes: integer('size_bytes'),
    /**
     * Set while the file counts against a reservation that has not settled,
     * so quota counts it once - as reserved, not also as stored.
     */
    reservationId: text('reservation_id').references(() => storageReservations.id, { onDelete: 'set null' }),
```

Import `bigint` from `drizzle-orm/pg-core`.

- [ ] **Step 4: Generate and migrate both databases** (commands as in Task 3 Step 2). Backfill existing books in the migration SQL file, appended by hand after the generated statements:

```sql
UPDATE books SET audio_home = 'device'
WHERE audio_home IS NULL
  AND EXISTS (SELECT 1 FROM chunks c JOIN audio_renditions r ON r.chunk_id = c.id WHERE c.book_id = books.id);
```

(Device label stays null for these: the Studio shows "another browser" until the owner opens it there.)

- [ ] **Step 5: Commit**

```bash
git add lib/db/schema.ts drizzle
git commit -m "feat: record where each book's audio lives"
```

### Task 6: Quota — usage, reserve, settle, cancel

**Files:**
- Modify: `lib/limits.ts`
- Create: `lib/storage/quota.ts`
- Test: `lib/storage/__tests__/quota.test.ts`

**Interfaces:**
- Produces:
  - `limits().cloudAudioBytes: number`, `limits().diskFloorBytes: number`
  - `type CloudUsage = { quotaBytes: number; storedBytes: number; reservedBytes: number; freeBytes: number }`
  - `cloudUsage(userId: string): Promise<CloudUsage>`
  - `class QuotaError extends Error { needed: number; free: number }`
  - `class ServerFullError extends Error`
  - `class ReservationBusyError extends Error`
  - `class IncompleteError extends Error { missing: string[] }` (rendition ids)
  - `reserve(userId, bookId, input: { kind: 'move-to-cloud' | 'generate-to-cloud'; bytes: number; deviceId: string }): Promise<{ id: string; bytes: number; expiresAt: Date }>`
  - `settleReservation(userId, bookId): Promise<void>`
  - `cancelReservation(userId, bookId): Promise<string[]>` — storage keys the caller must delete
  - `estimateRunBytes(userId, bookId, voiceId, providerId, chapterId?: string): Promise<number>`
  - `BYTES_PER_CHAR = 506`, `ESTIMATE_MARGIN = 1.15`, `RESERVATION_TTL_MS = 7 days`

- [ ] **Step 1: Limits.** In `limits()` add:

```ts
    cloudAudioBytes: num('LIMIT_CLOUD_AUDIO_BYTES', 1_073_741_824),
    diskFloorBytes: num('LIMIT_DISK_FLOOR_BYTES', 10_737_418_240),
```

- [ ] **Step 2: Write the failing tests** (DB-backed; follow `lib/pipeline/__tests__/synthesize.test.ts` for `describe.skipIf(!TEST_DB)`, dynamic imports in `beforeAll`, and cleanup by tracked user ids)

```ts
// lib/storage/__tests__/quota.test.ts — fixtures: one user, two books with
// chunks; LIMIT_CLOUD_AUDIO_BYTES set to 1000, LIMIT_DISK_FLOOR_BYTES to 1 and
// LOCAL_STORAGE_DIR to a mkdtemp directory in beforeEach, so the numbers stay
// small and the disk-floor check has a real directory to statfs.

  // The rule the owner set: a book that does not fit is refused before one
  // byte moves, never uploaded in part and split across two places.
  it('refuses a reservation that does not fit, and records nothing', async () => {
    await expect(quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 1200, deviceId: 'd1' }))
      .rejects.toMatchObject({ name: 'QuotaError', needed: 1200, free: 1000 })
    expect(await quota.cloudUsage(userId)).toMatchObject({ reservedBytes: 0, freeBytes: 1000 })
  })

  // Without the per-user lock both requests read 1000 free and both succeed.
  it('cannot oversubscribe with two reservations at once', async () => {
    const results = await Promise.allSettled([
      quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 700, deviceId: 'd1' }),
      quota.reserve(userId, bookB, { kind: 'move-to-cloud', bytes: 700, deviceId: 'd1' }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  // Reserved bytes become stored bytes, and an over-estimate is released.
  it('settles a generate reservation into stored bytes', async () => {
    await quota.reserve(userId, bookA, { kind: 'generate-to-cloud', bytes: 600, deviceId: 'd1' })
    await putStagedRendition(bookA, { sizeBytes: 450 }) // helper: rendition row with key, size, reservation_id
    await quota.settleReservation(userId, bookA)
    expect(await quota.cloudUsage(userId)).toMatchObject({ storedBytes: 450, reservedBytes: 0, freeBytes: 550 })
  })

  // The flip is the only way a book changes home, and it must not happen
  // while any chunk is still only on the device.
  it('refuses to flip a move while a rendition has no file', async () => {
    await quota.reserve(userId, bookA, { kind: 'move-to-cloud', bytes: 600, deviceId: 'd1' })
    await putStagedRendition(bookA, { sizeBytes: 300 })
    await putDeviceRendition(bookA) // storage_key null
    await expect(quota.settleReservation(userId, bookA)).rejects.toMatchObject({ name: 'IncompleteError' })
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioHome).toBe('device')
  })
```

Write `putStagedRendition` and `putDeviceRendition` in the test file: each inserts a chunk-backed `audio_renditions` row for the book's next chunk, with `storageKey` `renditions/test/<uuid>.mp3` (or null), `sizeBytes`, and `reservationId` from the book's reservation row (or null). Set `bookA.audioHome = 'device'` in the flip test's arrange step.

- [ ] **Step 3: Run** — `npx vitest run lib/storage/__tests__/quota.test.ts` — expected FAIL (module missing).

- [ ] **Step 4: Implement `lib/storage/quota.ts`**

```ts
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { statfs } from 'node:fs/promises'
import { db } from '@/lib/db'
import { audioRenditions, books, chapters, chunks, storageReservations } from '@/lib/db/schema'
import { limits } from '@/lib/limits'
import { NotFoundError } from '@/lib/pipeline/ingest'

/** Measured: 15.8 characters per second of speech, at 64 kbps (8,000 B/s). */
export const BYTES_PER_CHAR = 506
export const ESTIMATE_MARGIN = 1.15
export const RESERVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export type CloudUsage = { quotaBytes: number; storedBytes: number; reservedBytes: number; freeBytes: number }
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export class QuotaError extends Error {
  constructor(readonly needed: number, readonly free: number) {
    super(`Needs ${needed} bytes; ${free} free.`)
    this.name = 'QuotaError'
  }
}
export class ServerFullError extends Error {
  constructor() { super('The server is short of disk space.'); this.name = 'ServerFullError' }
}
export class ReservationBusyError extends Error {
  constructor() { super('This book is already moving or generating to the cloud.'); this.name = 'ReservationBusyError' }
}
export class IncompleteError extends Error {
  constructor(readonly missing: string[]) {
    super(`${missing.length} passages are not in the cloud yet.`)
    this.name = 'IncompleteError'
  }
}

/**
 * stored + reserved. Bytes uploaded under a reservation that has not settled
 * belong to the reservation, so they are counted once.
 */
export async function cloudUsage(userId: string, tx: Tx | typeof db = db): Promise<CloudUsage> {
  const [stored] = await tx
    .select({ n: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}), 0)::bigint` })
    .from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(books.userId, userId), eq(books.audioHome, 'cloud'),
      isNotNull(audioRenditions.storageKey), isNull(audioRenditions.reservationId)))
  const [reserved] = await tx
    .select({ n: sql<number>`coalesce(sum(${storageReservations.bytes}), 0)::bigint` })
    .from(storageReservations)
    .where(eq(storageReservations.userId, userId))
  const quotaBytes = limits().cloudAudioBytes
  const storedBytes = Number(stored?.n ?? 0)
  const reservedBytes = Number(reserved?.n ?? 0)
  return { quotaBytes, storedBytes, reservedBytes, freeBytes: Math.max(0, quotaBytes - storedBytes - reservedBytes) }
}

async function assertDiskHasRoom(): Promise<void> {
  const dir = process.env.LOCAL_STORAGE_DIR
  if (!dir) throw new ServerFullError()
  const s = await statfs(dir)
  // A full disk stops Postgres, which takes every book down with it.
  if (s.bavail * s.bsize < limits().diskFloorBytes) throw new ServerFullError()
}

async function ownedBookRow(tx: Tx, userId: string, bookId: string) {
  const [book] = await tx.select().from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
  if (!book) throw new NotFoundError()
  return book
}

export async function reserve(
  userId: string,
  bookId: string,
  input: { kind: 'move-to-cloud' | 'generate-to-cloud'; bytes: number; deviceId: string },
): Promise<{ id: string; bytes: number; expiresAt: Date }> {
  await assertDiskHasRoom()
  return db.transaction(async (tx) => {
    // Serialises every reservation for this reader, so two cannot both read
    // the same free space and both fit into it.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'reserve:' + userId}))`)
    const book = await ownedBookRow(tx, userId, bookId)
    const [busy] = await tx.select({ id: storageReservations.id }).from(storageReservations)
      .where(eq(storageReservations.bookId, bookId)).limit(1)
    if (busy) throw new ReservationBusyError()
    const usage = await cloudUsage(userId, tx)
    if (input.bytes > usage.freeBytes) throw new QuotaError(input.bytes, usage.freeBytes)
    const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS)
    const [row] = await tx.insert(storageReservations)
      .values({ userId, bookId, kind: input.kind, bytes: input.bytes, deviceId: input.deviceId, expiresAt })
      .returning({ id: storageReservations.id, bytes: storageReservations.bytes, expiresAt: storageReservations.expiresAt })
    // A book with no audio yet takes its home from its first run.
    if (input.kind === 'generate-to-cloud' && book.audioHome === null) {
      await tx.update(books).set({ audioHome: 'cloud' }).where(eq(books.id, bookId))
    }
    return row
  })
}

/**
 * The end of a reservation that went right.
 *
 * generate-to-cloud: the book is already a cloud book; its new files become
 * stored bytes and whatever the estimate over-counted is released.
 *
 * move-to-cloud: the flip. Every rendition of the book must have a file on
 * the server, or nothing changes; then, in the same transaction, the book
 * becomes a cloud book.
 */
export async function settleReservation(userId: string, bookId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await ownedBookRow(tx, userId, bookId)
    const [res] = await tx.select().from(storageReservations)
      .where(eq(storageReservations.bookId, bookId)).limit(1)
    if (!res) return
    if (res.kind === 'move-to-cloud') {
      const missing = await tx.select({ id: audioRenditions.id }).from(audioRenditions)
        .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
        .where(and(eq(chunks.bookId, bookId), isNull(audioRenditions.storageKey)))
      if (missing.length > 0) throw new IncompleteError(missing.map((m) => m.id))
      await tx.update(books)
        .set({ audioHome: 'cloud', audioDeviceId: null, audioDeviceLabel: null })
        .where(eq(books.id, bookId))
    }
    await tx.update(audioRenditions).set({ reservationId: null })
      .where(eq(audioRenditions.reservationId, res.id))
    await tx.delete(storageReservations).where(eq(storageReservations.id, res.id))
  })
}

/**
 * The end of a reservation that did not. A move leaves the book on its
 * device and removes what was staged; a run is settled instead, because its
 * book is already a cloud book and what arrived is real.
 * Returns the storage keys the caller must delete after this commits.
 */
export async function cancelReservation(userId: string, bookId: string): Promise<string[]> {
  const [res] = await db.select().from(storageReservations)
    .innerJoin(books, eq(books.id, storageReservations.bookId))
    .where(and(eq(storageReservations.bookId, bookId), eq(books.userId, userId))).limit(1)
  if (!res) return []
  if (res.storage_reservations.kind === 'generate-to-cloud') {
    await settleReservation(userId, bookId)
    return []
  }
  return db.transaction(async (tx) => {
    const staged = await tx.select({ id: audioRenditions.id, key: audioRenditions.storageKey })
      .from(audioRenditions).where(eq(audioRenditions.reservationId, res.storage_reservations.id))
    await tx.update(audioRenditions)
      .set({ storageKey: null, sizeBytes: null, reservationId: null })
      .where(eq(audioRenditions.reservationId, res.storage_reservations.id))
    await tx.delete(storageReservations).where(eq(storageReservations.id, res.storage_reservations.id))
    return staged.flatMap((s) => (s.key ? [s.key] : []))
  })
}

/** Characters still to be spoken in a run, at the measured rate, plus a margin. */
export async function estimateRunBytes(
  userId: string, bookId: string, voiceId: string, providerId: string, chapterId?: string,
): Promise<number> {
  const [row] = await db
    .select({ chars: sql<number>`coalesce(sum(length(coalesce(${chunks.normalizedText}, ${chunks.rawText}))), 0)::bigint` })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .innerJoin(chapters, eq(chapters.id, chunks.chapterId))
    .leftJoin(audioRenditions, and(eq(audioRenditions.chunkId, chunks.id),
      eq(audioRenditions.voiceId, voiceId), eq(audioRenditions.providerId, providerId)))
    .where(and(eq(books.id, bookId), eq(books.userId, userId), eq(chapters.matter, 'body'),
      isNull(audioRenditions.storageKey),
      chapterId ? eq(chunks.chapterId, chapterId) : undefined))
  return Math.ceil(Number(row?.chars ?? 0) * BYTES_PER_CHAR * ESTIMATE_MARGIN)
}
```

- [ ] **Step 5: Run** the quota tests — PASS. Mutate: delete the `pg_advisory_xact_lock` line and confirm the oversubscribe test fails; restore.

- [ ] **Step 6: Commit**

```bash
git add lib/limits.ts lib/storage
git commit -m "feat: admit cloud audio through reservations under a quota"
```

### Task 7: Storage and reservation routes

**Files:**
- Create: `app/api/storage/route.ts`
- Create: `app/api/books/[id]/reservation/route.ts`
- Create: `app/api/books/[id]/reservation/settle/route.ts`
- Create: `lib/storage/summary.ts`
- Test: `app/api/__tests__/reservation-route.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/storage` → `{ usage: CloudUsage; books: { id: string; title: string; home: 'cloud' | 'device' | null; deviceLabel: string | null; sizeBytes: number; reservation: { kind: string; bytes: number } | null }[] }`
  - `POST /api/books/[id]/reservation` body `{ kind: 'move-to-cloud', bytes: number } | { kind: 'generate-to-cloud', voiceId: string, chapterId?: string }`, header `x-device-id` → `201 { id, bytes, expiresAt }` | `409 { error: 'quota', needed, free }` | `409 { error: 'busy' }` | `503 { error: 'server-full' }` | `404`
  - `DELETE /api/books/[id]/reservation` → `204`
  - `POST /api/books/[id]/reservation/settle` → `204` | `409 { error: 'incomplete', missing: string[] }`
  - `storageSummary(userId): Promise<StorageSummary>` in `lib/storage/summary.ts`

- [ ] **Step 1: Failing test** — one test, the reader-visible contract of a refusal:

```ts
  // The Studio draws the fit preview from these two numbers; without them
  // the reader is told "no" without being told by how much.
  it('answers a reservation that does not fit with needed and free', async () => {
    mockUser(userId)
    process.env.LIMIT_CLOUD_AUDIO_BYTES = '1000'
    const res = await POST(new Request(`http://x/api/books/${bookId}/reservation`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-device-id': 'd1' },
      body: JSON.stringify({ kind: 'move-to-cloud', bytes: 1200 }),
    }), { params: Promise.resolve({ id: bookId }) })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'quota', needed: 1200, free: 1000 })
  })
```

Mock `requireUserId` the way `app/api/__tests__/rendition-route.test.ts` does.

- [ ] **Step 2: Run** — FAIL (route missing).

- [ ] **Step 3: Implement the reservation route**

```ts
// app/api/books/[id]/reservation/route.ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { getFileStorage, ttsProviderId } from '@/lib/adapters'
import { NotFoundError } from '@/lib/pipeline/ingest'
import {
  reserve, cancelReservation, estimateRunBytes,
  QuotaError, ServerFullError, ReservationBusyError,
} from '@/lib/storage/quota'

type Ctx = { params: Promise<{ id: string }> }

async function user(): Promise<string | NextResponse> {
  try { return await requireUserId() } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export const POST = withRoute('books.reservation.create', async (request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  const deviceId = request.headers.get('x-device-id')?.trim()
  if (!deviceId || deviceId.length > 64) return NextResponse.json({ error: 'x-device-id is required' }, { status: 400 })

  let body: { kind?: unknown; bytes?: unknown; voiceId?: unknown; chapterId?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) }

  try {
    let bytes: number
    if (body.kind === 'move-to-cloud' && typeof body.bytes === 'number' && Number.isInteger(body.bytes) && body.bytes > 0) {
      bytes = body.bytes
    } else if (body.kind === 'generate-to-cloud' && typeof body.voiceId === 'string') {
      // Computed here, never taken from the client.
      bytes = await estimateRunBytes(userId, id, body.voiceId, ttsProviderId(),
        typeof body.chapterId === 'string' ? body.chapterId : undefined)
    } else {
      return NextResponse.json({ error: 'Invalid reservation' }, { status: 400 })
    }
    const row = await reserve(userId, id, { kind: body.kind, bytes, deviceId })
    return NextResponse.json(row, { status: 201 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof QuotaError) return NextResponse.json({ error: 'quota', needed: err.needed, free: err.free }, { status: 409 })
    if (err instanceof ReservationBusyError) return NextResponse.json({ error: 'busy' }, { status: 409 })
    if (err instanceof ServerFullError) return NextResponse.json({ error: 'server-full' }, { status: 503 })
    throw err
  }
})

export const DELETE = withRoute('books.reservation.cancel', async (_request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  const keys = await cancelReservation(userId, id)
  const storage = getFileStorage()
  // After the commit: the rows no longer point at these, so a failed unlink
  // leaves an orphan for the sweep, never a row pointing at nothing.
  for (const key of keys) await storage.delete(key).catch(() => {})
  return new NextResponse(null, { status: 204 })
})
```

(Check how `withRoute` passes unexpected throws — it logs `http.request.failed` and answers 500; that is the behaviour wanted for the final `throw err`.)

- [ ] **Step 4: Settle route**

```ts
// app/api/books/[id]/reservation/settle/route.ts
// Same auth preamble as the reservation route.
export const POST = withRoute('books.reservation.settle', async (_request: Request, { params }: Ctx) => {
  // ...userId...
  const { id } = await params
  try {
    await settleReservation(userId, id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof IncompleteError) return NextResponse.json({ error: 'incomplete', missing: err.missing }, { status: 409 })
    throw err
  }
})
```

Write the auth preamble out in full in each route file (a route file exports only handlers; the `user()` helper above is a module-private function, which is allowed).

- [ ] **Step 5: Summary and its route**

```ts
// lib/storage/summary.ts
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, books, chunks, storageReservations } from '@/lib/db/schema'
import { cloudUsage, type CloudUsage } from './quota'

export type StorageSummary = {
  usage: CloudUsage
  books: { id: string; title: string; home: 'cloud' | 'device' | null; deviceLabel: string | null
    sizeBytes: number; reservation: { kind: string; bytes: number } | null }[]
}

export async function storageSummary(userId: string): Promise<StorageSummary> {
  const rows = await db
    .select({
      id: books.id, title: books.title, home: books.audioHome, deviceLabel: books.audioDeviceLabel,
      sizeBytes: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}) filter (where ${isNotNull(audioRenditions.storageKey)}), 0)::bigint`,
      kind: storageReservations.kind, reserved: storageReservations.bytes,
    })
    .from(books)
    .leftJoin(chunks, eq(chunks.bookId, books.id))
    .leftJoin(audioRenditions, eq(audioRenditions.chunkId, chunks.id))
    .leftJoin(storageReservations, eq(storageReservations.bookId, books.id))
    .where(eq(books.userId, userId))
    .groupBy(books.id, storageReservations.id)
  return {
    usage: await cloudUsage(userId),
    books: rows.map((r) => ({
      id: r.id, title: r.title, home: r.home, deviceLabel: r.deviceLabel, sizeBytes: Number(r.sizeBytes),
      reservation: r.kind ? { kind: r.kind, bytes: Number(r.reserved) } : null,
    })),
  }
}
```

`app/api/storage/route.ts`: `GET` → auth preamble → `NextResponse.json(await storageSummary(userId))`.

- [ ] **Step 6: Run** `npx vitest run app/api/__tests__/reservation-route.test.ts app/__tests__/auth-coverage.test.ts` — PASS. `npm run typecheck`, `npm run build:verify` — exit 0.

- [ ] **Step 7: Commit and push**

```bash
git add app/api/storage app/api/books/[id]/reservation lib/storage app/api/__tests__/reservation-route.test.ts
git commit -m "feat: routes to reserve, settle and cancel cloud space"
git push -u origin feat/cloud-storage-record
```

---

# Part 3 — Uploads that survive interruption

Branch: `feat/upload-queue`

### Task 8: One storage model; the rendition route decides per book

**Files:**
- Modify: `lib/adapters/index.ts` (retire `AUDIO_STORAGE`; `getAdapters().storage` becomes `getFileStorage()`)
- Modify: `lib/pipeline/synthesize.ts` (`storeRendition`)
- Modify: `app/api/chunks/[id]/rendition/route.ts`
- Modify: `lib/player/manifest.ts`
- Modify: `app/books/[id]/page.tsx`, `components/library/OrphanSweep.tsx` (drop `NEXT_PUBLIC_AUDIO_STORAGE`)
- Modify: `.github/workflows/ci.yml`, `Dockerfile`, `docker-compose.yml`, `.env.example`
- Modify: `lib/adapters/__tests__/index.test.ts`, `app/api/__tests__/rendition-route.test.ts`
- Create: `lib/storage/home.ts` (first half)
- Create: `app/api/books/[id]/home/route.ts` (device home only; Part 4 adds the move)

**Interfaces:**
- Produces:
  - `storeRendition(userId, chunkId, providerId, voiceId, mp3: Uint8Array | null, durationMs: number, opts: { deviceId: string | null }): Promise<{ renditionId: string; durationMs: number; sizeBytes: number | null; cached: boolean }>`
  - Errors: `NoHomeError`, `WrongDeviceError`, `NoReservationError`, `ReservationExceededError` (in `lib/storage/home.ts`)
  - `setDeviceHome(userId, bookId, device: { id: string; label: string }, opts: { reset: boolean }): Promise<void>`
  - `POST /api/books/[id]/home { to: 'device', deviceId, label, reset?: boolean }` → `204` | `409 { error: 'not-device' }` (home is cloud; use a move)
  - Rendition route, JSON body `{ durationMs }` + `x-device-id`: writes the row only. Audio body + `x-expected-bytes`: stores the file under the book's reservation.
  - Manifest: `storageKey` is null unless the book's home is `'cloud'`.

- [ ] **Step 1: Failing tests** in `app/api/__tests__/rendition-route.test.ts` (rewrite the file's browser-mode cases for the new model; keep its fixtures). Three tests, each a decision:

```ts
  // A cut connection delivers a short body. It must leave nothing behind
  // that playback would trust: no file under the real key, no row.
  it('stores nothing when the body is shorter than declared', async () => {
    await reserveFor(bookId, 10_000)
    const mp3 = mp3Fixture()
    const res = await POST(uploadRequest(chunkId, mp3.subarray(0, mp3.length - 10), { expected: mp3.length }), ctx(chunkId))
    expect(res.status).toBe(400)
    expect(await renditionFor(chunkId)).toBeUndefined()
    expect(await getFileStorage().exists(renditionKey(chunkId, 'kokoro', 'af_heart'))).toBe(false)
  })

  // Uploads are admitted by a reservation; without one the quota is unguarded.
  it('refuses audio for a book with no reservation', async () => {
    await setHome(bookId, { home: 'cloud', deviceId: null })
    const mp3 = mp3Fixture()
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
```

Helpers in the test file: `uploadRequest(chunkId, bytes, { expected })` builds a POST with `content-type: audio/mpeg`, `x-expected-bytes`, `x-device-id: laptop`, `?voice=af_heart&duration=1500`; `durationRequest` builds the JSON form with `x-device-id`; `reserveFor(bookId, bytes)` calls `reserve()` with kind `generate-to-cloud`; `setHome` updates the `books` row directly.

- [ ] **Step 2: Run** — expected FAIL.

- [ ] **Step 3: Retire the audio mode.** In `lib/adapters/index.ts`:
  - `StorageKind` becomes `'local' | 'supabase'`.
  - `selectStorageKind`: if `env.AUDIO_STORAGE !== undefined` throw `'AUDIO_STORAGE is retired: every deployment stores files under LOCAL_STORAGE_DIR, and each book chooses where its audio lives.'`; otherwise the existing Supabase/local checks, and throw when neither is set.
  - `getAdapters()` returns `{ storage: getFileStorage() }` for `'local'`, typed `AudioStorage` (not nullable). `tsc` now lists every `storage === null` branch: in `app/api/audio/[key]/route.ts` delete the 503 branch; in `lib/pipeline/ingest.ts` `deleteBook` drop the `storage === null` check; in `app/api/chunks/[id]/synthesize/route.ts` keep behaviour for the Gemini path with the non-null storage.
  - Update `lib/adapters/__tests__/index.test.ts`: replace the browser-mode cases with one test that `AUDIO_STORAGE` set at all throws, naming `LOCAL_STORAGE_DIR`.
  - CI, `Dockerfile`, `docker-compose.yml`, `.env.example`: remove `AUDIO_STORAGE` and `NEXT_PUBLIC_AUDIO_STORAGE` (and the Dockerfile `ARG`/`ENV` pair with its comment).
  - `app/books/[id]/page.tsx`: `LocalAudioProvider enabled` becomes `true` (every book may hold local audio: device books, and chunks in transit). `OrphanSweep`: `useAudioStore(true)`.

- [ ] **Step 4: Home errors and device homes** — `lib/storage/home.ts`:

```ts
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, books, chunks } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'

export class NoHomeError extends Error { constructor() { super('Choose where this book\'s audio lives first.'); this.name = 'NoHomeError' } }
export class WrongDeviceError extends Error { constructor() { super('This book\'s audio lives in another browser.'); this.name = 'WrongDeviceError' } }
export class NoReservationError extends Error { constructor() { super('No cloud space is reserved for this book.'); this.name = 'NoReservationError' } }
export class ReservationExceededError extends Error { constructor() { super('This book has outgrown the space reserved for it.'); this.name = 'ReservationExceededError' } }
export class NotDeviceError extends Error { constructor() { super('This book lives in the cloud; move it instead.'); this.name = 'NotDeviceError' } }

/**
 * Make one browser the home of a book's audio.
 *
 * reset: "Generate it here instead" - the audio is in a browser this one
 * cannot reach (or one whose storage was cleared), so the book's rendition
 * rows are deleted and it generates from scratch here. Without the reset the
 * old rows would stay keyless forever, and a later move to the cloud could
 * never flip.
 */
export async function setDeviceHome(
  userId: string, bookId: string, device: { id: string; label: string }, opts: { reset: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [book] = await tx.select().from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()
    if (book.audioHome === 'cloud') throw new NotDeviceError()
    if (opts.reset) {
      const ids = tx.select({ id: chunks.id }).from(chunks).where(eq(chunks.bookId, bookId))
      await tx.delete(audioRenditions).where(inArray(audioRenditions.chunkId, ids))
    }
    await tx.update(books)
      .set({ audioHome: 'device', audioDeviceId: device.id, audioDeviceLabel: device.label.slice(0, 80) })
      .where(eq(books.id, bookId))
  })
}
```

`app/api/books/[id]/home/route.ts` `POST`: auth preamble; parse `{ to, deviceId, label, reset }`; `to === 'device'` → `setDeviceHome`, `204`; `NotDeviceError` → `409 { error: 'not-device' }`; `NotFoundError` → 404; anything else 400. (Part 4 adds `move: true`.)

- [ ] **Step 5: `storeRendition` learns homes and reservations.** Replace its `deps` parameter with `opts: { deviceId: string | null }` and take storage from `getFileStorage()`. After `ownedChunk` and validation, before `hit()`:

```ts
  const [book] = await db.select().from(books).where(eq(books.id, bookId)).limit(1)
  if (book.audioHome === null) throw new NoHomeError()

  let reservationId: string | null = null
  if (mp3 === null) {
    // Duration only: the bytes stay in the browser that made them. Allowed
    // for a device book from its own device, and for a cloud book whose
    // audio is on its way (the upload queue sends the bytes next).
    if (book.audioHome === 'device' && book.audioDeviceId !== opts.deviceId) throw new WrongDeviceError()
  } else {
    const [res] = await db.select().from(storageReservations)
      .where(eq(storageReservations.bookId, bookId)).limit(1)
    if (!res) throw new NoReservationError()
    const [staged] = await db
      .select({ n: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}), 0)::bigint` })
      .from(audioRenditions)
      .where(and(eq(audioRenditions.reservationId, res.id),
        sql`not (${audioRenditions.chunkId} = ${chunkId} and ${audioRenditions.voiceId} = ${voiceId})`))
    if (Number(staged?.n ?? 0) + mp3.byteLength > res.bytes) throw new ReservationExceededError()
    reservationId = res.id
    await db.update(storageReservations)
      .set({ expiresAt: new Date(Date.now() + RESERVATION_TTL_MS) })
      .where(eq(storageReservations.id, res.id))
  }
```

`hit()` is skipped when `mp3 !== null` (an upload always writes). In the write path set, on insert and in the upsert branch:

```ts
  storageKey: key,                                  // null for duration-only
  sizeBytes: mp3?.byteLength ?? null,
  reservationId,
```

A duration-only write for an existing row sets `storageKey: null, sizeBytes: null, reservationId: null` — a regenerated passage is in transit until its bytes arrive. Return `sizeBytes`.

- [ ] **Step 6: Route.** In `app/api/chunks/[id]/rendition/route.ts`:
  - Branch on the request's `content-type`: `application/json` → duration-only; `audio/mpeg` → upload. (The old rule "branch on configuration, never on content type" existed so a client could not skip uploading on a server-storage deployment; now the book's home and reservation decide that, inside `storeRendition`.) Replace that comment with this reasoning.
  - Read `x-device-id` (≤ 64 chars) and pass it as `opts.deviceId`.
  - Upload path: after reading the body, `const expected = Number(request.headers.get('x-expected-bytes'))`; if `!Number.isInteger(expected) || total !== expected` → `400 { error: 'Audio body is incomplete' }` before `storeRendition`.
  - Map errors: `NoHomeError` → `409 { error: 'no-home' }`, `WrongDeviceError` → `409 { error: 'wrong-device' }`, `NoReservationError` → `409 { error: 'no-reservation' }`, `ReservationExceededError` → `409 { error: 'reservation-exceeded' }`.
  - Response adds `sizeBytes`.

- [ ] **Step 7: Manifest.** In `bookManifest`, select `audioHome` in the ownership query and map `storageKey: book.audioHome === 'cloud' ? r.storageKey ?? null : null`, with a comment: a device book being moved to the cloud has files on the server that are not its home yet; other devices must not play half a book.

- [ ] **Step 8: The player looks here first, then in the cloud.** With the local store enabled for every book, `PlayerBar` passes the blob resolver whenever a store exists, and that resolver answers null for a chunk this browser does not hold - so a cloud book would never play. In `components/player/PlayerBar.tsx`, compose the two:

```tsx
  // This browser's copy first (a device book, or a passage still on its way
  // to the cloud), then the server's. One rule covers both homes.
  const resolveAny = useCallback(
    (i: number): string | null => {
      const blob = resolveSrc(i)
      if (blob) return blob
      const slot = timeline.slots.find((s) => s.chunkIndex === i)
      return slot?.storageKey ? audioUrl(slot.storageKey, slot.renditionId) : null
    },
    [resolveSrc, timeline],
  )
```

and pass `resolveAny` where `local.store ? resolveSrc : undefined` was passed. Import `audioUrl` from `@/hooks/useAudiobookPlayer`. The stable-identity requirement in `useBlobUrls` still holds: `audioUrl` returns the same string for the same rendition.

- [ ] **Step 9: Run** `npm test` (shared infrastructure: adapters, schema) and `npm run build:verify` — both exit 0.

- [ ] **Step 10: Commit**

```bash
git add -A lib app components Dockerfile docker-compose.yml .env.example .github
git status --short   # confirm .env is not listed
git commit -m "feat: decide per book whether audio uploads, not per deployment"
```

### Task 9: Outbox and device identity in IndexedDB

**Files:**
- Modify: `lib/audio/browser-store.ts`
- Create: `lib/audio/device.ts`
- Test: `lib/audio/__tests__/browser-store.test.ts` (add `fake-indexeddb` as a dev dependency if the file does not already use it: `npm i -D fake-indexeddb`, and `import 'fake-indexeddb/auto'` at the top)

**Interfaces:**
- Produces on `BrowserAudioStore`:
  - `type OutboxEntry = { chunkId: string; providerId: string; voiceId: string; bookId: string; sizeBytes: number; queuedAt: number }`
  - `enqueue(entry: OutboxEntry): Promise<void>`
  - `outbox(bookId?: string): Promise<OutboxEntry[]>`
  - `dequeue(chunkId: string, providerId: string, voiceId: string): Promise<void>`
  - `heldRenditions(bookId: string): Promise<{ chunkId: string; providerId: string; voiceId: string; sizeBytes: number; durationMs: number }[]>`
  - `deviceId(): Promise<string>`
- `deviceLabel(userAgent: string): string` in `lib/audio/device.ts`

- [ ] **Step 1: Failing test**

```ts
  // Clearing the site's data must take the device id with the audio: that is
  // how the app tells "this browser was cleared" from "still holds it".
  it('keeps one device id per database, and a fresh database gets a new one', async () => {
    const a = await IndexedDbAudioStore.open('t-device-1')
    expect(await a.deviceId()).toBe(await a.deviceId())
    const b = await IndexedDbAudioStore.open('t-device-2')
    expect(await b.deviceId()).not.toBe(await a.deviceId())
  })
```

- [ ] **Step 2: Run** — FAIL (`deviceId` is not a function).

- [ ] **Step 3: Implement.** `VERSION = 2`; `onupgradeneeded` creates stores conditionally by `event.oldVersion`:

```ts
      open.onupgradeneeded = (event) => {
        const db = open.result
        if (event.oldVersion < 1) {
          const store = db.createObjectStore(STORE, { keyPath: ['chunkId', 'providerId', 'voiceId'] })
          store.createIndex('byBookVoice', ['bookId', 'providerId', 'voiceId'], { unique: false })
          store.createIndex('byBook', 'bookId', { unique: false })
        }
        if (event.oldVersion < 2) {
          // Passages waiting to reach the server. Keys only; the bytes stay in
          // `renditions`, so a passage is never stored twice on this device.
          const outbox = db.createObjectStore(OUTBOX, { keyPath: ['chunkId', 'providerId', 'voiceId'] })
          outbox.createIndex('byBook', 'bookId', { unique: false })
          db.createObjectStore(META)
        }
      }
```

with `const OUTBOX = 'outbox'` and `const META = 'meta'`. Methods:

```ts
  async enqueue(entry: OutboxEntry): Promise<void> {
    await req(this.db.transaction(OUTBOX, 'readwrite').objectStore(OUTBOX).put(entry))
  }

  async outbox(bookId?: string): Promise<OutboxEntry[]> {
    const store = this.db.transaction(OUTBOX, 'readonly').objectStore(OUTBOX)
    const rows = (await req(bookId ? store.index('byBook').getAll(bookId) : store.getAll())) as OutboxEntry[]
    return rows.sort((a, b) => a.queuedAt - b.queuedAt)
  }

  async dequeue(chunkId: string, providerId: string, voiceId: string): Promise<void> {
    await req(this.db.transaction(OUTBOX, 'readwrite').objectStore(OUTBOX).delete([chunkId, providerId, voiceId]))
  }

  async heldRenditions(bookId: string) {
    const rows = (await req(this.tx('readonly').index('byBook').getAll(bookId))) as HeldRendition[]
    return rows.map((r) => ({ chunkId: r.chunkId, providerId: r.providerId, voiceId: r.voiceId,
      sizeBytes: r.bytes.size, durationMs: r.durationMs }))
  }

  async deviceId(): Promise<string> {
    const tx = this.db.transaction(META, 'readwrite').objectStore(META)
    const existing = (await req(tx.get('deviceId'))) as string | undefined
    if (existing) return existing
    const id = crypto.randomUUID()
    await req(this.db.transaction(META, 'readwrite').objectStore(META).put(id, 'deviceId'))
    return id
  }
```

`deleteBook` also clears the book's outbox entries (same `byBook` cursor pattern it already uses).

```ts
// lib/audio/device.ts
/** "Chrome on macOS" - enough to recognise a browser, nothing more. */
export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'this device'
  return `${browser} on ${os}`
}
```

- [ ] **Step 4: Run** the store tests — PASS. Typecheck — exit 0.

- [ ] **Step 5: Commit**

```bash
git add lib/audio package.json package-lock.json
git commit -m "feat: an outbox and a device id in the browser's audio store"
```

### Task 10: The upload queue

**Files:**
- Create: `lib/audio/transport.ts`
- Create: `lib/audio/upload-queue.ts`
- Create: `stores/transferStore.ts`
- Create: `components/storage/UploadQueueHost.tsx`
- Modify: `app/layout.tsx` (mount the host inside the signed-in shell)
- Modify: `lib/synthesis/browser-runner.ts`
- Test: `lib/audio/__tests__/upload-queue.test.ts`

**Interfaces:**
- Consumes: `BrowserAudioStore` (Task 9), rendition route (Task 8), settle route (Task 7).
- Produces:
  - `type SendResult = { ok: true; sizeBytes: number } | { ok: false; status: number; error?: string }`
  - `sendRendition(entry: OutboxEntry, bytes: Blob, deviceId: string, durationMs: number, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<SendResult>` (XHR)
  - `class UploadQueue` with `constructor(deps: QueueDeps)`, `wake(): void`, `setRunActive(bookId: string, active: boolean): void`, `stop(): void`
  - `type QueueDeps = { store: BrowserAudioStore; send: typeof sendRendition; settle: (bookId: string) => Promise<'settled' | 'incomplete' | 'error'>; deviceId: string; report: (e: TransferEvent) => void; sleep?: (ms: number) => Promise<void> }`
  - `type TransferEvent = { type: 'start' | 'progress' | 'done' | 'blocked' | 'offline' | 'settled'; bookId: string; chunkId?: string; loaded?: number; total?: number; error?: string }`
  - `useTransferStore` (zustand): `byBook: Record<string, BookTransfer>`, `apply(e: TransferEvent)`; `BookTransfer = { status: 'running' | 'offline' | 'blocked' | 'done'; direction: 'up' | 'down'; totalBytes: number; doneBytes: number; current: { chunkId: string; loaded: number; total: number } | null; finished: string[]; error?: string }`

- [ ] **Step 1: Failing test** — the interruption the owner described:

```ts
// lib/audio/__tests__/upload-queue.test.ts
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { IndexedDbAudioStore } from '../browser-store'
import { UploadQueue } from '../upload-queue'

async function seed(store: IndexedDbAudioStore, n: number) {
  for (let i = 0; i < n; i++) {
    const r = { chunkId: `c${i}`, bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart', durationMs: 1000,
      bytes: new Blob([new Uint8Array(100)], { type: 'audio/mpeg' }) }
    await store.put(r)
    await store.enqueue({ chunkId: r.chunkId, bookId: 'b', providerId: 'kokoro', voiceId: 'af_heart', sizeBytes: 100, queuedAt: i })
  }
}

describe('UploadQueue', () => {
  // Generation finished on the laptop, then the network dropped halfway
  // through the upload. Nothing may be lost, nothing sent twice needlessly,
  // and the passages that were confirmed must not be sent again.
  it('resumes after an interruption and sends only what was not confirmed', async () => {
    const store = await IndexedDbAudioStore.open('t-queue-1')
    await seed(store, 4)
    const sent: string[] = []
    let failFrom = 2
    const send = async (entry: { chunkId: string }) => {
      if (sent.length >= failFrom) return { ok: false as const, status: 0 } // connection lost
      sent.push(entry.chunkId)
      return { ok: true as const, sizeBytes: 100 }
    }
    const settled: string[] = []
    const q = new UploadQueue({ store, send: send as never, deviceId: 'laptop', report: () => {},
      settle: async (b) => { settled.push(b); return 'settled' }, sleep: async () => {} , maxAttempts: 1 })
    await q.drain()
    expect(sent).toEqual(['c0', 'c1'])
    expect((await store.outbox('b')).map((e) => e.chunkId)).toEqual(['c2', 'c3'])
    expect(settled).toEqual([])

    failFrom = Infinity // the connection is back
    await q.drain()
    expect(sent).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(await store.outbox('b')).toEqual([])
    expect(settled).toEqual(['b'])
  })
})
```

(`drain()` is the queue's single pass, public for tests; `wake()` schedules it. `maxAttempts` bounds retries within one pass so the test does not back off forever.)

- [ ] **Step 2: Run** — FAIL (module missing).

- [ ] **Step 3: Transport**

```ts
// lib/audio/transport.ts
import type { OutboxEntry } from './browser-store'

export type SendResult = { ok: true; sizeBytes: number } | { ok: false; status: number; error?: string }

/**
 * XMLHttpRequest rather than fetch: fetch reports no upload progress, and
 * the transfer panel draws each passage's progress as it goes.
 */
export function sendRendition(
  entry: OutboxEntry, bytes: Blob, deviceId: string, durationMs: number,
  onProgress: (loaded: number) => void, signal: AbortSignal,
): Promise<SendResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    const url = `/api/chunks/${entry.chunkId}/rendition?voice=${encodeURIComponent(entry.voiceId)}&duration=${durationMs}`
    xhr.open('POST', url)
    xhr.setRequestHeader('content-type', 'audio/mpeg')
    xhr.setRequestHeader('x-expected-bytes', String(bytes.size))
    xhr.setRequestHeader('x-device-id', deviceId)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      let body: { sizeBytes?: number; error?: string } = {}
      try { body = JSON.parse(xhr.responseText) } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && typeof body.sizeBytes === 'number') {
        resolve({ ok: true, sizeBytes: body.sizeBytes })
      } else {
        resolve({ ok: false, status: xhr.status, error: body.error })
      }
    }
    xhr.onerror = () => resolve({ ok: false, status: 0 })
    signal.addEventListener('abort', () => { xhr.abort(); resolve({ ok: false, status: 0 }) }, { once: true })
    xhr.send(bytes)
  })
}
```

- [ ] **Step 4: Queue**

```ts
// lib/audio/upload-queue.ts
import type { BrowserAudioStore, OutboxEntry } from './browser-store'
import type { SendResult } from './transport'

export type TransferEvent = {
  type: 'start' | 'progress' | 'done' | 'blocked' | 'offline' | 'settled'
  bookId: string; chunkId?: string; loaded?: number; total?: number; error?: string
}

export type QueueDeps = {
  store: BrowserAudioStore
  send: (entry: OutboxEntry, bytes: Blob, deviceId: string, durationMs: number,
    onProgress: (loaded: number) => void, signal: AbortSignal) => Promise<SendResult>
  settle: (bookId: string) => Promise<'settled' | 'incomplete' | 'error'>
  deviceId: string
  report: (e: TransferEvent) => void
  sleep?: (ms: number) => Promise<void>
  maxAttempts?: number
}

const BLOCKING = new Set(['no-reservation', 'reservation-exceeded', 'no-home', 'wrong-device'])

/**
 * Sends passages waiting in this browser's outbox to the server.
 *
 * The rule it keeps: a passage leaves the outbox only when the server has
 * confirmed the same number of bytes. Until then it stays, and the next pass
 * - on app start, on reconnect, on a new passage - sends it again. Sending
 * twice is harmless: the server replaces rather than duplicates.
 */
export class UploadQueue {
  private running = false
  private again = false
  private abort = new AbortController()
  private active = new Set<string>()
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: QueueDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  /** A run is still producing passages for this book; do not settle it yet. */
  setRunActive(bookId: string, active: boolean): void {
    if (active) this.active.add(bookId)
    else { this.active.delete(bookId); this.wake() }
  }

  wake(): void {
    if (this.running) { this.again = true; return }
    void this.drain()
  }

  stop(): void { this.abort.abort() }

  async drain(): Promise<void> {
    this.running = true
    try {
      do {
        this.again = false
        const entries = await this.deps.store.outbox()
        const blocked = new Set<string>()
        for (const entry of entries) {
          if (this.abort.signal.aborted) return
          if (blocked.has(entry.bookId)) continue
          const result = await this.sendOne(entry)
          if (result === 'offline') return
          if (result === 'blocked') blocked.add(entry.bookId)
        }
        for (const bookId of new Set(entries.map((e) => e.bookId))) {
          if (blocked.has(bookId) || this.active.has(bookId)) continue
          if ((await this.deps.store.outbox(bookId)).length > 0) continue
          const outcome = await this.deps.settle(bookId)
          if (outcome === 'settled') this.deps.report({ type: 'settled', bookId })
          if (outcome === 'incomplete') this.again = true
        }
      } while (this.again)
    } finally {
      this.running = false
    }
  }

  private async sendOne(entry: OutboxEntry): Promise<'sent' | 'blocked' | 'offline' | 'gone'> {
    const { store, send, deviceId, report } = this.deps
    const blob = await store.get(entry.chunkId, entry.providerId, entry.voiceId)
    if (!blob) {
      // The browser dropped the bytes before they left. The passage shows as
      // not generated and the next run makes it again.
      await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
      return 'gone'
    }
    const durationMs = (await store.heldRenditions(entry.bookId))
      .find((h) => h.chunkId === entry.chunkId && h.voiceId === entry.voiceId)?.durationMs ?? 0
    report({ type: 'start', bookId: entry.bookId, chunkId: entry.chunkId, total: blob.size })
    const attempts = this.deps.maxAttempts ?? Infinity
    for (let attempt = 0, wait = 1000; attempt < attempts; attempt++, wait = Math.min(wait * 2, 60_000)) {
      const result = await send(entry, blob, deviceId, durationMs,
        (loaded) => report({ type: 'progress', bookId: entry.bookId, chunkId: entry.chunkId, loaded, total: blob.size }),
        this.abort.signal)
      if (result.ok && result.sizeBytes === blob.size) {
        await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
        report({ type: 'done', bookId: entry.bookId, chunkId: entry.chunkId, total: blob.size })
        return 'sent'
      }
      if (!result.ok && result.status === 404) {
        await store.dequeue(entry.chunkId, entry.providerId, entry.voiceId)
        return 'gone'
      }
      if (!result.ok && result.status === 409 && result.error && BLOCKING.has(result.error)) {
        report({ type: 'blocked', bookId: entry.bookId, error: result.error })
        return 'blocked'
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        report({ type: 'offline', bookId: entry.bookId })
        return 'offline'
      }
      await this.sleep(wait)
    }
    report({ type: 'offline', bookId: entry.bookId })
    return 'offline'
  }
}
```

- [ ] **Step 5: Run** the queue test — PASS. Mutate: dequeue before `send` resolves; the test must fail. Restore.

- [ ] **Step 6: Transfer store**

```ts
// stores/transferStore.ts
import { create } from 'zustand'
import type { TransferEvent } from '@/lib/audio/upload-queue'

export type BookTransfer = {
  status: 'running' | 'offline' | 'blocked' | 'done'
  direction: 'up' | 'down'
  totalBytes: number
  doneBytes: number
  current: { chunkId: string; loaded: number; total: number } | null
  finished: string[]
  error?: string
}

const empty = (): BookTransfer => ({ status: 'running', direction: 'up', totalBytes: 0, doneBytes: 0, current: null, finished: [] })

export const useTransferStore = create<{
  byBook: Record<string, BookTransfer>
  apply: (e: TransferEvent) => void
  begin: (bookId: string, direction: 'up' | 'down', totalBytes: number) => void
}>((set) => ({
  byBook: {},
  begin: (bookId, direction, totalBytes) =>
    set((s) => ({ byBook: { ...s.byBook, [bookId]: { ...empty(), direction, totalBytes } } })),
  apply: (e) => set((s) => {
    const t = s.byBook[e.bookId] ?? empty()
    let next: BookTransfer = t
    if (e.type === 'start') next = { ...t, status: 'running', current: { chunkId: e.chunkId!, loaded: 0, total: e.total! } }
    if (e.type === 'progress') next = { ...t, current: { chunkId: e.chunkId!, loaded: e.loaded!, total: e.total! } }
    if (e.type === 'done') next = { ...t, doneBytes: t.doneBytes + e.total!, current: null, finished: [...t.finished, e.chunkId!] }
    if (e.type === 'blocked') next = { ...t, status: 'blocked', error: e.error }
    if (e.type === 'offline') next = { ...t, status: 'offline' }
    if (e.type === 'settled') next = { ...t, status: 'done', current: null }
    return { byBook: { ...s.byBook, [e.bookId]: next } }
  }),
}))
```

- [ ] **Step 7: Host** — mounted once, so any open tab drains the outbox; only one tab at a time holds the lock.

```tsx
// components/storage/UploadQueueHost.tsx
'use client'

import { useEffect } from 'react'
import { IndexedDbAudioStore } from '@/lib/audio/browser-store'
import { sendRendition } from '@/lib/audio/transport'
import { UploadQueue } from '@/lib/audio/upload-queue'
import { useTransferStore } from '@/stores/transferStore'

let queue: UploadQueue | null = null
/** For the runner and the move flows: nudge the queue, mark a run's life. */
export function uploadQueue(): UploadQueue | null { return queue }

async function settle(bookId: string): Promise<'settled' | 'incomplete' | 'error'> {
  const res = await fetch(`/api/books/${bookId}/reservation/settle`, { method: 'POST' })
  if (res.status === 204) return 'settled'
  if (res.status === 409) return 'incomplete'
  return 'error'
}

export function UploadQueueHost() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.locks) return
    const stop = new AbortController()
    // Web Locks: two tabs never upload the same passage. The second tab
    // waits here and takes over if the first one closes.
    void navigator.locks.request('audio-upload', { signal: stop.signal }, async () => {
      const store = await IndexedDbAudioStore.open()
      const deviceId = await store.deviceId()
      queue = new UploadQueue({ store, send: sendRendition, settle, deviceId,
        report: (e) => useTransferStore.getState().apply(e) })
      const wake = () => queue?.wake()
      window.addEventListener('online', wake)
      document.addEventListener('visibilitychange', wake)
      queue.wake()
      await new Promise<void>((resolve) => stop.signal.addEventListener('abort', () => resolve(), { once: true }))
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
      queue.stop()
      queue = null
    }).catch(() => {})
    return () => stop.abort()
  }, [])
  return null
}
```

Mount `<UploadQueueHost />` in `app/layout.tsx` where the signed-in providers render (next to the existing client providers).

- [ ] **Step 8: Runner writes locally first.** In `lib/synthesis/browser-runner.ts`, the runner receives `home: 'cloud' | 'device'` and `deviceId` in its options. Per passage, replacing the `local ? … : …` upload branch:
  1. POST the duration-only JSON row with `x-device-id` (the invariant "held locally implies a row" is unchanged).
  2. `local.store.put(...)` as today.
  3. If `home === 'cloud'`: `local.store.enqueue({ ..., sizeBytes: mp3.byteLength, queuedAt: Date.now() })` then `uploadQueue()?.wake()`.
  4. A `409` from step 1 with `error: 'wrong-device' | 'no-home'` ends the run with an `onEvent({ type: 'blocked', reason })` the panel already has room to show (add the event type).
  At run start call `uploadQueue()?.setRunActive(bookId, true)`; in the run's `finally`, `setRunActive(bookId, false)`.

- [ ] **Step 9: Run** `npx vitest run lib/audio lib/synthesis components/synthesis` — PASS; `npm run typecheck` — exit 0; `npm run build:verify` — exit 0.

- [ ] **Step 10: Commit and push**

```bash
git add lib/audio stores/transferStore.ts components/storage app/layout.tsx lib/synthesis
git commit -m "feat: an upload queue that survives power, network and closed tabs"
git push -u origin feat/upload-queue
```

---

# Part 4 — Moving books, sweeping, and knowing what is really there

Branch: `feat/move-books`

### Task 11: Move to device (server side) and the renditions list

**Files:**
- Modify: `lib/storage/home.ts`
- Modify: `app/api/books/[id]/home/route.ts`
- Create: `app/api/books/[id]/renditions/route.ts`
- Test: `lib/storage/__tests__/home.test.ts`

**Interfaces:**
- Produces:
  - `listRenditions(userId, bookId): Promise<{ id: string; chunkId: string; providerId: string; voiceId: string; storageKey: string | null; sizeBytes: number | null; durationMs: number }[]>`
  - `moveHomeToDevice(userId, bookId, device: { id: string; label: string }): Promise<string[]>` — keys to delete after commit
  - `POST /api/books/[id]/home { to: 'device', deviceId, label, move: true }` → `204`
  - `GET /api/books/[id]/renditions` → `{ home, deviceId, deviceLabel, renditions: [...] }`

- [ ] **Step 1: Failing test**

```ts
  // After the move the server must hold nothing for this book: no file the
  // quota still counts, no key a second device would try to play.
  it('moves a cloud book to one device and releases every file', async () => {
    await makeCloudBook(bookId, 3) // helper: 3 renditions with keys and sizes, audio_home 'cloud'
    const keys = await home.moveHomeToDevice(userId, bookId, { id: 'laptop', label: 'Chrome on macOS' })
    expect(keys).toHaveLength(3)
    const rows = await home.listRenditions(userId, bookId)
    expect(rows.every((r) => r.storageKey === null && r.sizeBytes === null)).toBe(true)
    expect(await cloudUsage(userId)).toMatchObject({ storedBytes: 0 })
  })
```

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**

```ts
export async function listRenditions(userId: string, bookId: string) {
  const [book] = await db.select({ id: books.id }).from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
  if (!book) throw new NotFoundError()
  return db.select({
    id: audioRenditions.id, chunkId: audioRenditions.chunkId, providerId: audioRenditions.providerId,
    voiceId: audioRenditions.voiceId, storageKey: audioRenditions.storageKey,
    sizeBytes: audioRenditions.sizeBytes, durationMs: audioRenditions.durationMs,
  }).from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .where(eq(chunks.bookId, bookId))
}

/**
 * The flip for a move off the cloud. The client calls this only after it has
 * downloaded every passage and checked each size; the server cannot see into
 * a browser, and the only thing a lying client risks is its own audio.
 */
export async function moveHomeToDevice(
  userId: string, bookId: string, device: { id: string; label: string },
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const [book] = await tx.select().from(books)
      .where(and(eq(books.id, bookId), eq(books.userId, userId))).limit(1)
    if (!book) throw new NotFoundError()
    const ids = tx.select({ id: chunks.id }).from(chunks).where(eq(chunks.bookId, bookId))
    const stored = await tx.select({ key: audioRenditions.storageKey }).from(audioRenditions)
      .where(and(inArray(audioRenditions.chunkId, ids), isNotNull(audioRenditions.storageKey)))
    await tx.update(audioRenditions).set({ storageKey: null, sizeBytes: null, reservationId: null })
      .where(inArray(audioRenditions.chunkId, ids))
    await tx.update(books)
      .set({ audioHome: 'device', audioDeviceId: device.id, audioDeviceLabel: device.label.slice(0, 80) })
      .where(eq(books.id, bookId))
    return stored.flatMap((s) => (s.key ? [s.key] : []))
  })
}
```

Home route: `move: true` → `moveHomeToDevice`, then delete each key through `getFileStorage().delete` after the commit (errors ignored; the sweep catches them); otherwise `setDeviceHome` as before. Renditions route: auth preamble, `listRenditions` plus the book's `audioHome`, `audioDeviceId`, `audioDeviceLabel`.

- [ ] **Step 4: Run** — PASS. Commit:

```bash
git add lib/storage app/api/books/[id]/home app/api/books/[id]/renditions
git commit -m "feat: move a book's audio off the cloud onto one device"
```

### Task 12: The move flows in the browser

**Files:**
- Create: `lib/audio/moves.ts`
- Test: none of its own — each step is a call already covered (reserve refusal, queue resume, flip refusal, move-to-device); the flows are verified by hand in Task 16.

**Interfaces:**
- Produces:
  - `type MoveOutcome = { ok: true } | { ok: false; reason: 'quota'; needed: number; free: number } | { ok: false; reason: 'no-room-here' | 'busy' | 'server-full' | 'failed'; message: string }`
  - `moveToCloud(bookId: string): Promise<MoveOutcome>`
  - `moveToDevice(bookId: string, onProgress: (done: number, total: number) => void): Promise<MoveOutcome>`

- [ ] **Step 1: Implement**

```ts
// lib/audio/moves.ts
import { IndexedDbAudioStore } from './browser-store'
import { deviceLabel } from './device'
import { audioUrl } from '@/hooks/useAudiobookPlayer'
import { uploadQueue } from '@/components/storage/UploadQueueHost'
import { useTransferStore } from '@/stores/transferStore'

export type MoveOutcome =
  | { ok: true }
  | { ok: false; reason: 'quota'; needed: number; free: number }
  | { ok: false; reason: 'no-room-here' | 'busy' | 'server-full' | 'failed'; message: string }

/**
 * The whole book is sized and admitted first; a book that does not fit is
 * refused before one byte moves. Then every held passage joins the outbox,
 * and the queue flips the book once the server holds all of them.
 */
export async function moveToCloud(bookId: string): Promise<MoveOutcome> {
  const store = await IndexedDbAudioStore.open()
  const held = await store.heldRenditions(bookId)
  const bytes = held.reduce((n, h) => n + h.sizeBytes, 0)
  const res = await fetch(`/api/books/${bookId}/reservation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-id': await store.deviceId() },
    body: JSON.stringify({ kind: 'move-to-cloud', bytes }),
  })
  if (res.status === 409) {
    const body = await res.json()
    if (body.error === 'quota') return { ok: false, reason: 'quota', needed: body.needed, free: body.free }
    return { ok: false, reason: 'busy', message: 'This book is already moving.' }
  }
  if (res.status === 503) return { ok: false, reason: 'server-full', message: 'The server is short of space. Your book is unchanged.' }
  if (!res.ok) return { ok: false, reason: 'failed', message: 'The move could not start. Your book is unchanged.' }

  useTransferStore.getState().begin(bookId, 'up', bytes)
  const now = Date.now()
  for (const [i, h] of held.entries()) {
    await store.enqueue({ ...h, bookId, queuedAt: now + i })
  }
  uploadQueue()?.wake()
  return { ok: true }
}

/**
 * Every passage is downloaded and its size checked before the server is told;
 * until then the book is a cloud book and plays everywhere, so an interrupted
 * move costs nothing and running it again skips what is already here.
 */
export async function moveToDevice(
  bookId: string, onProgress: (done: number, total: number) => void,
): Promise<MoveOutcome> {
  const store = await IndexedDbAudioStore.open()
  const list = await (await fetch(`/api/books/${bookId}/renditions`)).json() as {
    renditions: { id: string; chunkId: string; providerId: string; voiceId: string; storageKey: string | null; sizeBytes: number | null; durationMs: number }[]
  }
  const remote = list.renditions.filter((r) => r.storageKey)
  const total = remote.reduce((n, r) => n + (r.sizeBytes ?? 0), 0)
  const estimate = await navigator.storage?.estimate?.()
  if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < total) {
    return { ok: false, reason: 'no-room-here', message: 'This browser does not have room for this book.' }
  }
  await navigator.storage?.persist?.()

  useTransferStore.getState().begin(bookId, 'down', total)
  let done = 0
  for (const r of remote) {
    const have = await store.get(r.chunkId, r.providerId, r.voiceId)
    if (!have || have.size !== r.sizeBytes) {
      const blob = await (await fetch(audioUrl(r.storageKey!, r.id))).blob()
      if (blob.size !== r.sizeBytes) {
        return { ok: false, reason: 'failed', message: 'A passage arrived incomplete. Your book is still in the cloud; try again.' }
      }
      await store.put({ chunkId: r.chunkId, bookId, providerId: r.providerId, voiceId: r.voiceId,
        durationMs: r.durationMs, bytes: blob })
    }
    done += r.sizeBytes ?? 0
    useTransferStore.getState().apply({ type: 'done', bookId, chunkId: r.chunkId, total: r.sizeBytes ?? 0 })
    onProgress(done, total)
  }

  const res = await fetch(`/api/books/${bookId}/home`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'device', move: true, deviceId: await store.deviceId(), label: deviceLabel(navigator.userAgent) }),
  })
  if (!res.ok) return { ok: false, reason: 'failed', message: 'The move could not finish. Your book is still in the cloud.' }
  useTransferStore.getState().apply({ type: 'settled', bookId })
  return { ok: true }
}
```

After a reservation settles, the local copies go: in `UploadQueueHost`'s `report`, on `settled`, call `store.deleteBook(bookId)` and then `invalidate` the player's blob URLs for that book (dispatch a `window` event `audio:local-cleared` with the book id; `PlayerBar` listens and calls `invalidate` for each chunk). Either kind of settle leaves the book a cloud book whose every passage is on the server, so what this browser still holds is only transit copies — and they are deleted only after the destination is the home.

- [ ] **Step 2: Typecheck** — exit 0. Commit:

```bash
git add lib/audio/moves.ts components/storage/UploadQueueHost.tsx
git commit -m "feat: move a book to the cloud or to this browser, whole"
```

### Task 13: The nightly sweep

**Files:**
- Create: `lib/storage/sweep.ts`
- Create: `scripts/storage-sweep.mts`
- Test: `lib/storage/__tests__/sweep.test.ts`
- Modify: `README.md` §8 (cron line)

**Interfaces:**
- Produces: `sweep(now?: Date): Promise<{ expired: number; strays: number; orphans: number; missing: number }>`

- [ ] **Step 1: Failing test**

```ts
  // An abandoned move must give its space back and leave the book exactly as
  // it was: a device book, with nothing of it left on the server.
  it('releases an expired move and deletes what it staged', async () => {
    await reserveMove(bookA, 600)            // reservation row
    const key = await stageRendition(bookA, 300) // file on disk + row with key, size, reservation_id
    await expireReservation(bookA)           // expires_at in the past
    await sweep()
    expect(await cloudUsage(userId)).toMatchObject({ reservedBytes: 0, storedBytes: 0 })
    expect(await getFileStorage().exists(key)).toBe(false)
    const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookA))
    expect(book.audioHome).toBe('device')
  })
```

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**

```ts
// lib/storage/sweep.ts
import { lt, eq, isNotNull } from 'drizzle-orm'
import { readdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { db } from '@/lib/db'
import { audioRenditions, bookImages, books, storageReservations } from '@/lib/db/schema'
import { getFileStorage } from '@/lib/adapters'
import { cancelReservation } from './quota'
import { getLogger } from '@/lib/log'

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out
}

export async function sweep(now = new Date()) {
  const root = path.resolve(process.env.LOCAL_STORAGE_DIR!)
  const storage = getFileStorage()
  let expired = 0, strays = 0, orphans = 0, missing = 0

  // Reservations nobody finished: a move is undone, a run is settled.
  const stale = await db.select({ bookId: storageReservations.bookId, userId: storageReservations.userId })
    .from(storageReservations).where(lt(storageReservations.expiresAt, now))
  for (const r of stale) {
    for (const key of await cancelReservation(r.userId, r.bookId)) await storage.delete(key)
    expired++
  }

  // Temporary files from interrupted writes.
  for (const file of await walk(path.join(root, '.incoming'))) {
    if (now.getTime() - (await stat(file)).mtimeMs > 24 * 60 * 60 * 1000) { await unlink(file); strays++ }
  }

  // Files no row points at, and rows pointing at no file.
  const keys = new Set([
    ...(await db.select({ k: audioRenditions.storageKey }).from(audioRenditions).where(isNotNull(audioRenditions.storageKey))).map((r) => r.k!),
    ...(await db.select({ k: bookImages.storageKey }).from(bookImages).where(isNotNull(bookImages.storageKey))).map((r) => r.k!),
  ])
  for (const sub of ['renditions', 'images']) {
    for (const file of await walk(path.join(root, sub))) {
      const key = path.relative(root, file).split(path.sep).join('/')
      if (!keys.has(key)) { await unlink(file); orphans++ }
    }
  }
  for (const key of keys) {
    if (!key.startsWith('renditions/')) continue
    if ((await storage.size(key)) === null) {
      await db.update(audioRenditions).set({ storageKey: null, sizeBytes: null }).where(eq(audioRenditions.storageKey, key))
      getLogger().log({ level: 'error', event: 'storage.file.missing', storageKey: key })
      missing++
    }
  }
  return { expired, strays, orphans, missing }
}
```

(`books` import is unused; drop it if the linter complains.)

```ts
// scripts/storage-sweep.mts
process.loadEnvFile?.('.env')
const { sweep } = await import('../lib/storage/sweep')
console.log(JSON.stringify(await sweep()))
process.exit(0)
```

docs/self-hosting.md §8, in the cron block beside the backup line:

```
30 3 * * * cd /opt/audiobook && docker compose exec -T app npx tsx scripts/storage-sweep.mts >> /var/log/audiobook-sweep.log 2>&1
```

- [ ] **Step 4: Run** — PASS. Commit:

```bash
git add lib/storage/sweep.ts lib/storage/__tests__/sweep.test.ts scripts/storage-sweep.mts README.md
git commit -m "feat: a nightly sweep for abandoned moves and stray files"
```

### Task 14: Knowing what is really there

**Files:**
- Create: `hooks/useAudioPresence.ts`
- Create: `lib/audio/presence.ts`
- Test: `lib/audio/__tests__/presence.test.ts`

**Interfaces:**
- Produces:
  - `type Presence = { kind: 'ok' } | { kind: 'no-audio' } | { kind: 'cloud' } | { kind: 'missing-here'; missing: number } | { kind: 'elsewhere'; label: string | null } | { kind: 'uploading'; label: string | null; left: number } | { kind: 'stale-here'; home: 'cloud' | 'device'; label: string | null }`
  - `presence(input: { home: 'cloud' | 'device' | null; deviceId: string | null; deviceLabel: string | null; thisDevice: string; server: { chunkId: string; voiceId: string; storageKey: string | null }[]; held: { chunkId: string; voiceId: string }[]; reservation: boolean }): Presence`
  - `useAudioPresence(bookId: string): Presence | null`

- [ ] **Step 1: Failing test**

```ts
  // The browser is never trusted to report what it holds: it checks itself
  // against the server's list. A cleared or evicted store shows up here.
  it('reports passages the server expects but this browser no longer holds', () => {
    const p = presence({ home: 'device', deviceId: 'laptop', deviceLabel: 'Chrome on macOS', thisDevice: 'laptop',
      reservation: false,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: null }, { chunkId: 'b', voiceId: 'v', storageKey: null }],
      held: [{ chunkId: 'a', voiceId: 'v' }] })
    expect(p).toEqual({ kind: 'missing-here', missing: 1 })
  })
```

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**

```ts
// lib/audio/presence.ts
export type Presence =
  | { kind: 'ok' } | { kind: 'no-audio' } | { kind: 'cloud' }
  | { kind: 'missing-here'; missing: number }
  | { kind: 'elsewhere'; label: string | null }
  | { kind: 'uploading'; label: string | null; left: number }
  | { kind: 'stale-here'; home: 'cloud' | 'device'; label: string | null }

export function presence(i: {
  home: 'cloud' | 'device' | null; deviceId: string | null; deviceLabel: string | null; thisDevice: string
  server: { chunkId: string; voiceId: string; storageKey: string | null }[]
  held: { chunkId: string; voiceId: string }[]; reservation: boolean
}): Presence {
  const heldKeys = new Set(i.held.map((h) => `${h.chunkId}:${h.voiceId}`))
  if (i.home === null) return { kind: 'no-audio' }
  if (i.home === 'cloud') {
    return i.held.length > 0 && !i.reservation ? { kind: 'stale-here', home: 'cloud', label: null } : { kind: 'cloud' }
  }
  if (i.deviceId !== i.thisDevice) {
    if (i.reservation) return { kind: 'uploading', label: i.deviceLabel, left: i.server.filter((s) => !s.storageKey).length }
    return i.held.length > 0 ? { kind: 'stale-here', home: 'device', label: i.deviceLabel } : { kind: 'elsewhere', label: i.deviceLabel }
  }
  const missing = i.server.filter((s) => !heldKeys.has(`${s.chunkId}:${s.voiceId}`)).length
  return missing > 0 ? { kind: 'missing-here', missing } : { kind: 'ok' }
}
```

`hooks/useAudioPresence.ts`: on mount and on `useTransferStore` changes for the book, fetch `/api/books/${bookId}/renditions` and `/api/storage` (for the reservation flag), open the store, read `heldRenditions` and `deviceId`, and return `presence(...)`.

- [ ] **Step 4: Run** — PASS. Commit and push:

```bash
git add lib/audio/presence.ts lib/audio/__tests__/presence.test.ts hooks/useAudioPresence.ts
git commit -m "feat: check this browser's audio against the server's record"
git push -u origin feat/move-books
```

---

# Part 5 — What the reader sees

Branch: `feat/storage-ui`

Before any edit in this Part, run the impeccable setup (`impeccable context --target components/synthesis/AudioStudioDrawer.tsx`) and read `reference/craft-floor.md` from the impeccable skill. The direction is fixed by spec §12; this Part implements it.

### Task 15: Band layout and roll scheduling as pure functions

**Files:**
- Create: `lib/storage/band.ts`, `lib/storage/roll.ts`
- Test: `lib/storage/__tests__/band.test.ts`, `lib/storage/__tests__/roll.test.ts`

**Interfaces:**
- Produces:
  - `type BandSegment = { kind: 'stored' | 'reserved' | 'preview' | 'overflow'; from: number; to: number }` (fractions of the band, 0–1; `overflow` may exceed 1)
  - `bandSegments(usage: CloudUsage, previewBytes?: number): { segments: BandSegment[]; fits: boolean; shortBy: number }`
  - `type RollStep = { advance: number; durationMs: number; skipped: number }`
  - `nextRollStep(backlog: number, sinceLastMs: number): RollStep | null` — `null` means hold

- [ ] **Step 1: Failing tests**

```ts
  // The fit preview is how a reader sees why a move is refused: the part of
  // the book that does not fit runs past the band's end.
  it('draws the part of a book that does not fit past the end of the band', () => {
    const { segments, fits, shortBy } = bandSegments({ quotaBytes: 1000, storedBytes: 600, reservedBytes: 170, freeBytes: 230 }, 300)
    expect(fits).toBe(false)
    expect(shortBy).toBe(70)
    expect(segments.at(-2)).toEqual({ kind: 'preview', from: 0.77, to: 1 })
    expect(segments.at(-1)).toEqual({ kind: 'overflow', from: 1, to: 1.07 })
  })
```

```ts
  // Uploads can outrun any animation. The roll must never queue a backlog of
  // animations or strobe: it holds each line, then skips ahead.
  it('holds each line, speeds up under backlog, and skips past three', () => {
    expect(nextRollStep(1, 100)).toBeNull()
    expect(nextRollStep(1, 400)).toEqual({ advance: 1, durationMs: 380, skipped: 0 })
    expect(nextRollStep(3, 400)).toEqual({ advance: 1, durationMs: 220, skipped: 0 })
    expect(nextRollStep(15, 400)).toEqual({ advance: 13, durationMs: 220, skipped: 12 })
  })
```

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**

```ts
// lib/storage/band.ts
import type { CloudUsage } from './quota'

export type BandSegment = { kind: 'stored' | 'reserved' | 'preview' | 'overflow'; from: number; to: number }

const round = (n: number) => Math.round(n * 1000) / 1000

export function bandSegments(u: CloudUsage, previewBytes = 0) {
  const q = u.quotaBytes
  const stored = u.storedBytes / q
  const reserved = u.reservedBytes / q
  const segments: BandSegment[] = [
    { kind: 'stored', from: 0, to: round(stored) },
    { kind: 'reserved', from: round(stored), to: round(stored + reserved) },
  ]
  const shortBy = Math.max(0, previewBytes - u.freeBytes)
  if (previewBytes > 0) {
    const start = stored + reserved
    const end = start + previewBytes / q
    segments.push({ kind: 'preview', from: round(start), to: round(Math.min(end, 1)) })
    if (end > 1) segments.push({ kind: 'overflow', from: 1, to: round(end) })
  }
  return { segments, fits: shortBy === 0, shortBy }
}
```

```ts
// lib/storage/roll.ts
export const HOLD_MS = 350
export type RollStep = { advance: number; durationMs: number; skipped: number }

/** backlog: passages confirmed but not yet rolled past. */
export function nextRollStep(backlog: number, sinceLastMs: number): RollStep | null {
  if (backlog <= 0 || sinceLastMs < HOLD_MS) return null
  if (backlog > 3) return { advance: backlog - 2, durationMs: 220, skipped: backlog - 3 }
  return { advance: 1, durationMs: backlog > 1 ? 220 : 380, skipped: 0 }
}
```

(Check the first test's numbers against the implementation: stored 0.6 + reserved 0.17 = 0.77; preview to min(1.07, 1) = 1; overflow 1 → 1.07. If `skipped` for backlog 15 disagrees, the test is the specification: advance to leave two lines in view, skip counts what was never shown.)

- [ ] **Step 4: Run** — PASS. Commit:

```bash
git add lib/storage/band.ts lib/storage/roll.ts lib/storage/__tests__/band.test.ts lib/storage/__tests__/roll.test.ts
git commit -m "feat: the storage band's layout and the roll's pacing"
```

### Task 16: Storage band, home control, transfer panel, roll

**Files:**
- Modify: `app/globals.css` (Motion section)
- Create: `components/storage/StorageBand.tsx`
- Create: `components/storage/HomeControl.tsx`
- Create: `components/storage/TransferPanel.tsx`
- Create: `components/storage/TransferRoll.tsx`
- Modify: `components/synthesis/AudioStudioDrawer.tsx` (new "Where it lives" section above Export; "Store in" in Generate; the "Storage" row under "On this device" is removed — the band replaces it)
- Modify: `components/synthesis/SynthesisPanel.tsx` (passes `home` and `deviceId` to the runner; reserves before a cloud run)
- Modify: `components/chrome/HeadGenerate.tsx` (upload glyph and count)
- Modify: the library card component (home glyph; hatched line while uploading)
- Create: `components/settings/CloudStorage.tsx`; mount in `app/settings/page.tsx`
- Modify: `DESIGN.md` (Motion: The Roll Rule; the band; reduced-motion notes)

**Interfaces:**
- Consumes: `bandSegments`, `nextRollStep`, `useTransferStore`, `moveToCloud`, `moveToDevice`, `useAudioPresence`, `GET /api/storage`.

- [ ] **Step 1: CSS** — add to the Motion section of `app/globals.css`:

```css
/* Reserved space: Cut orange hatched - promised, not yet printed. The drift
   runs only while bytes are moving ([data-moving]) and stops offscreen via
   content-visibility on the sheet. */
.band-hatch {
  background-image: repeating-linear-gradient(-45deg,
    var(--series-cut) 0 2px, color-mix(in oklab, var(--series-cut) 35%, transparent) 2px 6px);
  background-size: 8.5px 8.5px;
}
.band-hatch[data-moving] { animation: hatch-drift 1.6s linear infinite; }
@keyframes hatch-drift { to { background-position: 8.5px 0; } }

/* The roll's window: lines fade to nothing at its top and bottom edges. */
.roll-mask {
  mask-image: linear-gradient(to bottom, transparent, #000 28%, #000 72%, transparent);
}

@media (prefers-reduced-motion: reduce) {
  .band-hatch[data-moving] { animation: none; }
}
```

- [ ] **Step 2: `StorageBand`**

```tsx
// components/storage/StorageBand.tsx
'use client'

import { useLayoutEffect, useRef } from 'react'
import { bandSegments } from '@/lib/storage/band'
import type { CloudUsage } from '@/lib/storage/quota'
import { formatBytes } from '@/lib/format'

/**
 * One band for the reader's gigabyte: stored ink, reserved hatch, free ground,
 * and - while a move is being considered - this book as an outlined Reading
 * blue segment, running past the band's end when it does not fit.
 */
export function StorageBand({ usage, previewBytes, moving }: { usage: CloudUsage; previewBytes?: number; moving?: boolean }) {
  const { segments, fits, shortBy } = bandSegments(usage, previewBytes)
  const reservedRef = useRef<HTMLDivElement>(null)
  const lastReserved = useRef(usage.reservedBytes)

  // The focal beat: when reserved space becomes stored, the hatch is printed
  // solid left to right - ink laid across a band.
  useLayoutEffect(() => {
    const el = reservedRef.current
    if (el && usage.reservedBytes < lastReserved.current && typeof el.animate === 'function') {
      el.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 820, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' })
    }
    lastReserved.current = usage.reservedBytes
  }, [usage.reservedBytes])

  return (
    <div>
      <div className="relative h-2.5 w-full bg-ground-sunk" role="img"
        aria-label={`Cloud storage: ${formatBytes(usage.storedBytes)} stored, ${formatBytes(usage.reservedBytes)} reserved, ${formatBytes(usage.freeBytes)} free of ${formatBytes(usage.quotaBytes)}`}>
        {segments.map((s) => (
          <div key={s.kind}
            ref={s.kind === 'reserved' ? reservedRef : undefined}
            data-moving={s.kind === 'reserved' && moving ? '' : undefined}
            className={`absolute inset-y-0 origin-left transition-[left,width] duration-[560ms] ease-[var(--ease-out)] ${
              s.kind === 'stored' ? 'bg-ink'
              : s.kind === 'reserved' ? 'band-hatch'
              : s.kind === 'preview' ? 'border border-reading bg-reading/15'
              : 'border border-dashed border-ink-soft bg-ink-soft/10'}`}
            style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }} />
        ))}
        {/* The 1 GB mark, drawn only when something runs past it. */}
        {!fits ? <div aria-hidden className="absolute -inset-y-1 right-0 w-px bg-ink" /> : null}
      </div>
      <p className="mt-2 flex justify-between gap-4 font-band text-xs text-ink-soft tnum">
        <span>Stored {formatBytes(usage.storedBytes)} · Reserved {formatBytes(usage.reservedBytes)} · Free {formatBytes(usage.freeBytes)}</span>
        <span className="text-ink-faint">of {formatBytes(usage.quotaBytes)}</span>
      </p>
      {previewBytes && !fits ? (
        <p className="mt-2 text-xs text-ink">
          Needs {formatBytes(previewBytes)} · {formatBytes(usage.freeBytes)} free. Free up {formatBytes(shortBy)} to move it.{' '}
          <a href="/settings#cloud-storage" className="underline underline-offset-2">See what’s using space</a>
        </p>
      ) : null}
    </div>
  )
}
```

(Width transitions here animate a 10px-tall absolutely positioned bar inside its own box; it does not reflow the page. If `formatBytes` lives elsewhere — it is already used in `AudioStudioDrawer.tsx` — import it from there.)

- [ ] **Step 3: `TransferRoll`**

```tsx
// components/storage/TransferRoll.tsx
'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { nextRollStep } from '@/lib/storage/roll'

export type RollLine = { chunkId: string; index: number; opening: string }

/**
 * Three passages in a masked window: the one just finished above, the one
 * uploading now in the middle, the next below. When the middle is confirmed
 * its tick draws and the column rolls up one line - the way the page moves
 * under the narration (DESIGN.md, The Roll Rule).
 */
export function TransferRoll({ lines, confirmed, currentProgress }: {
  lines: RollLine[]            // every passage in the move, in order
  confirmed: number            // how many are confirmed
  currentProgress: number      // 0-1 for the passage uploading now
}) {
  const [shown, setShown] = useState(confirmed)   // index of the middle line
  const [skipped, setSkipped] = useState(0)
  const last = useRef(0)
  const column = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const id = setInterval(() => {
      const step = nextRollStep(confirmed - shown, performance.now() - last.current)
      if (!step) return
      last.current = performance.now()
      const el = column.current
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (el && typeof el.animate === 'function') {
        el.animate(reduced
          ? [{ opacity: 0.4 }, { opacity: 1 }]
          : [{ transform: 'translateY(2.25rem)' }, { transform: 'translateY(0)' }],
          { duration: step.durationMs, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
      }
      setSkipped(step.skipped)
      setShown((s) => s + step.advance)
    }, 60)
    return () => clearInterval(id)
  }, [confirmed, shown])

  const window3 = [lines[shown - 1], lines[shown], lines[shown + 1]]
  return (
    <div aria-hidden className="roll-mask relative h-[6.75rem] overflow-hidden">
      <div ref={column} className="flex flex-col">
        {window3.map((line, i) => line ? (
          <div key={line.chunkId} className={`flex h-9 items-center gap-3 ${i === 1 ? 'text-ink' : 'text-ink-faint'}`}>
            <span className="w-4 shrink-0">{i === 0 ? <Check className="h-3.5 w-3.5 text-ready" /> : null}</span>
            <span className="shrink-0 font-band text-xs font-semibold tnum">Passage {line.index + 1}</span>
            <span className="relative min-w-0 truncate font-text text-sm italic">
              {line.opening}
              {i === 1 ? (
                <span className="absolute inset-x-0 -bottom-0.5 h-px origin-left bg-cut transition-transform duration-150"
                  style={{ transform: `scaleX(${currentProgress})` }} />
              ) : null}
            </span>
          </div>
        ) : <div key={`empty-${i}`} className="h-9" />)}
      </div>
      {skipped > 0 ? <span className="absolute right-0 top-1 font-band text-[10px] text-ink-faint tnum">+{skipped}</span> : null}
    </div>
  )
}
```

- [ ] **Step 4: `TransferPanel`**

```tsx
// components/storage/TransferPanel.tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import { useTransferStore } from '@/stores/transferStore'
import { usePresence } from '@/hooks/usePresence'
import { TransferRoll, type RollLine } from './TransferRoll'
import { formatBytes } from '@/lib/format'

type Chapter = { id: string; title: string; depth: number; startChunk: number }

export function TransferPanel({ bookId, lines, chapters, onPause, onCancel }: {
  bookId: string; lines: RollLine[]; chapters: Chapter[]
  onPause: () => void; onCancel: () => void
}) {
  const t = useTransferStore((s) => s.byBook[bookId])
  const shown = usePresence<HTMLDivElement>(Boolean(t && t.status !== 'done'), { direction: 'fade' })
  const [rate, setRate] = useState<number | null>(null)
  const samples = useRef<{ at: number; bytes: number }[]>([])

  useEffect(() => {
    if (!t) return
    const now = performance.now()
    samples.current = [...samples.current.filter((s) => now - s.at < 30_000), { at: now, bytes: t.doneBytes }]
    const first = samples.current[0]
    // Only after ten seconds of measured throughput, so the first estimate
    // is not a guess from one passage.
    if (now - first.at > 10_000) setRate((t.doneBytes - first.bytes) / ((now - first.at) / 1000))
  }, [t?.doneBytes])

  if (!shown.mounted || !t) return null
  const current = lines[t.finished.length]
  const chapter = current ? [...chapters].reverse().find((c) => c.startChunk <= current.index) : undefined
  const parent = chapter && chapter.depth > 0
    ? [...chapters].reverse().find((c) => c.startChunk <= chapter.startChunk && c.depth < chapter.depth) : undefined
  const left = t.totalBytes - t.doneBytes
  const minutes = rate && rate > 0 ? Math.max(1, Math.round(left / rate / 60)) : null

  return (
    <div ref={shown.ref} className="m-fade">
      <p className="font-band text-sm text-ink tnum" aria-live="polite">
        {t.direction === 'up' ? 'Moving to the cloud' : 'Moving to this device'} · {formatBytes(t.doneBytes)} of {formatBytes(t.totalBytes)}
        {minutes ? ` · about ${minutes} min left` : ''}
      </p>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={t.totalBytes} aria-valuenow={t.doneBytes}
        aria-valuetext={`${formatBytes(t.doneBytes)} of ${formatBytes(t.totalBytes)}`}
        className="relative mt-2 h-2 w-full overflow-hidden bg-ground-sunk">
        <div className="h-full origin-left bg-cut transition-transform duration-700 ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${t.totalBytes ? t.doneBytes / t.totalBytes : 0})` }} />
      </div>
      {chapter ? (
        <p key={chapter.id} className="m-print mt-3 truncate font-band text-xs text-ink-soft [direction:rtl] text-left">
          <bdi>{parent ? `${parent.title} › ` : ''}{chapter.title}</bdi>
        </p>
      ) : null}
      {t.status === 'offline' ? (
        <p className="mt-3 flex items-center gap-2 font-band text-xs text-ink">
          <span className="h-2 w-2 rounded-full bg-paused" /> Waiting for a connection
        </p>
      ) : (
        <div className="mt-2">
          <TransferRoll lines={lines} confirmed={t.finished.length}
            currentProgress={t.current ? t.current.loaded / t.current.total : 0} />
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onPause} className="press h-9 rounded-sm border border-rule-strong px-3 font-band text-sm text-ink hover:bg-ground-sunk">
          {t.status === 'running' ? 'Pause' : 'Resume'}
        </button>
        <button type="button" onClick={onCancel} className="press h-9 rounded-sm px-3 font-band text-sm text-ink-soft hover:bg-ground-sunk">
          Cancel · {t.direction === 'up' ? 'keeps the book on this device' : 'keeps the book in the cloud'}
        </button>
      </div>
    </div>
  )
}
```

The breadcrumb uses `direction: rtl` with `<bdi>` so truncation cuts from the left and keeps the chapter's own name, as the spec's phone rule requires. `m-print` wipes each new chapter in left to right; the `key` makes it replay on change.

- [ ] **Step 5: `HomeControl`** — a real radio group:

```tsx
// components/storage/HomeControl.tsx
'use client'

import { Cloud, Laptop } from 'lucide-react'

export function HomeControl({ home, onChoose, cloudDisabledReason }: {
  home: 'cloud' | 'device'; onChoose: (to: 'cloud' | 'device') => void; cloudDisabledReason?: string
}) {
  const option = (to: 'cloud' | 'device', label: string, Icon: typeof Cloud, disabled?: boolean) => (
    <label className={`press flex h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-sm border font-band text-sm ${
      home === to ? 'border-ink bg-ink text-ground' : 'border-rule text-ink hover:bg-ground-sunk'} ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}>
      <input type="radio" name="audio-home" value={to} checked={home === to} disabled={disabled}
        onChange={() => onChoose(to)} className="sr-only" />
      <Icon aria-hidden className="h-4 w-4" /> {label}
    </label>
  )
  return (
    <fieldset>
      <legend className="sr-only">Where this book’s audio lives</legend>
      <div className="flex gap-2">
        {option('cloud', 'Cloud', Cloud, Boolean(cloudDisabledReason))}
        {option('device', 'This device', Laptop)}
      </div>
      {cloudDisabledReason ? <p className="mt-2 text-xs text-ink-soft">{cloudDisabledReason}</p> : null}
    </fieldset>
  )
}
```

- [ ] **Step 6: Studio wiring** (`AudioStudioDrawer.tsx`, `SynthesisPanel.tsx`)
  - Fetch `GET /api/storage` when the Studio opens and after every `settled` event; hold `usage` and this book's `sizeBytes`/`home`.
  - **Generate section**, only when `presence.kind === 'no-audio'`: `HomeControl` labelled "Store in", default Cloud when `estimate ≤ usage.freeBytes`; under Cloud `About {estimate} · {free} free`. The estimate is `characters × 506 × 1.15`, computed on the client from the manifest's text lengths for the preview only; the server computes its own when reserving.
  - Starting a run: if the book has no home yet → for Cloud, `POST reservation { kind: 'generate-to-cloud', voiceId, chapterId? }` (409 quota → show the band's refusal line, do not start); for This device, `POST home { to: 'device', deviceId, label }`. For a cloud book with a home already, reserve before each run the same way. Pass `home` and `deviceId` to the runner.
  - **"Where it lives" section** (new, above Export): the home glyph and name ("In the cloud" / "In Chrome on macOS"), the `StorageBand`, and one action: `Move to the cloud` / `Move to this device`. The action expands inline (usePresence, `m-rise`) into the fit preview (`previewBytes` = this book's held bytes) and one sentence:
    - to cloud: "Plays on any device you sign in on. This browser’s copy is removed once every passage is safely uploaded."
    - to device: "Plays only in this browser and doesn’t sync. The browser can clear it; you’d need to generate it again."
    and a confirm button, disabled with the refusal line when it does not fit.
  - While a transfer runs, the section shows `TransferPanel` instead of the action. Build `lines` from the manifest (`chunkIndex`, first six words of `rawText` + "…"), `chapters` from the chapters prop with each chapter's first chunk index.
  - Cancel → `DELETE /api/books/[id]/reservation` (up) or abort the download loop (down). Pause → `uploadQueue()?.stop()` / resume by creating a fresh queue via `wake` (for simplicity Pause may be omitted in the first cut if it complicates the host; if omitted, drop the button rather than ship a dead one).
  - **Presence notices** at the top of the Studio and in the narration strip, from `useAudioPresence`:
    - `missing-here` → "{n} passages were cleared from this browser." + `Generate them again`.
    - `elsewhere` → "This book’s audio is in {label ?? 'another browser'}." + `Generate it here instead` (confirm, then `POST home { to: 'device', reset: true }`).
    - `uploading` → "Uploading from {label} · {left} passages left".
    - `stale-here` → "This book now lives {home === 'cloud' ? 'in the cloud' : `in ${label}`}." + `Free this browser’s copy` (→ `store.deleteBook`).
  - Blocked queue (`reservation-exceeded`) → the two choices from spec §6: `Free up space` (link to settings) and `Keep it on this device` (→ `moveToDevice`).
  - The "Storage" row under "On this device" is removed; the voice note "Each voice keeps its own audio in this browser" becomes "Each voice keeps its own audio" (it may now be in the cloud).

- [ ] **Step 7: Ambient states**
  - `HeadGenerate.tsx`: while `useTransferStore` has a running `up` transfer for this book, the chip shows `CloudUpload` and `{left} left` in place of the spinner and count, same size and tooltip pattern ("Uploading to the cloud").
  - Library card: a `Cloud` or `Laptop` glyph (12px, `text-ink-faint`) beside the progress line from `/api/books` (add `audioHome` to `listBooks`); a hatched `band-hatch` 2px line under the cover while that book has a reservation.

- [ ] **Step 8: Settings** — `components/settings/CloudStorage.tsx` (section `id="cloud-storage"`): heading "Cloud storage", `StorageBand`, then a ruled `dl` of cloud books: title, size, `Move to this device` and `Delete audio` (the latter confirms, then `DELETE /api/books/[id]/voice-audio` if such a route exists for clearing audio; otherwise route through the existing Studio "clear audio" server call, which must also delete files and null keys for cloud books — check `ClearVoiceAudio` in `AudioStudioDrawer.tsx` and extend its server call accordingly).

- [ ] **Step 9: DESIGN.md** — under Motion › Named Rules add:

```md
**The Roll Rule.** A queue consumed in reading order rolls up, the way the
page moves under the narration: the passage just sent fades upward and out,
the next rises into its place. The one exception to the One Direction Rule,
and only the transfer panel uses it. Each line holds at least 350ms; a
backlog speeds the roll and past three skips ahead with a count, so it never
strobes. Under reduced motion it crossfades in place.

**Reserved Is Hatched.** Space promised to a book is Cut orange, hatched -
not yet printed. It drifts only while bytes move. When a move completes the
hatch is printed solid left to right: the band's one authored beat.
```

- [ ] **Step 10: Verify in the owner's Chrome** (claude-in-chrome tools, per memory; the app runs only on port 3000):
  1. A device book: Studio → Move to the cloud with the quota set low (`LIMIT_CLOUD_AUDIO_BYTES` in `.env.local`) → the preview overflows, the button is disabled, the line reads "Free up …".
  2. Raise the quota → move → the roll runs, the chapter breadcrumb wipes on chapter change; toggle DevTools offline mid-move → "Waiting for a connection"; back online → resumes; close the tab mid-move, reopen → "Resuming"; at the end the reserved hatch prints solid and the book plays from the cloud in a second browser profile.
  3. Move back to this device → the other profile shows "This book's audio is in Chrome on macOS".
  4. Clear site data for localhost in the first profile → reopen the book → "Generate it here instead".
  5. Phone width 390px and dark theme: the band, the roll and the breadcrumb truncate correctly; reduced motion (DevTools rendering emulation) crossfades the roll.

- [ ] **Step 11: Run** `npm test`, `npm run typecheck`, `npm run build:verify` — all exit 0. Commit and push:

```bash
git add app/globals.css components hooks lib stores app/settings DESIGN.md
git commit -m "feat: the storage band, moves and the transfer roll in the studio"
git push -u origin feat/storage-ui
```

### Task 16b: Audio backup for device books

Added 2026-09-24 at the owner's request. A device book's audio dies with the browser's site data; a backup file lets the reader restore it without regenerating. Deliberately narrow so it cannot be misused: **audio only, for a book already in this account's library, matched to the server's own record of that book's passages**. It holds no book text (so it cannot stand in for a book), it restores nothing the reader did not already generate (generation stays the enforceable boundary), and chunk ids are unique per upload per account (so it cannot be used across accounts, or to cycle books past the 5-book cap by deleting and re-uploading). It does not recover a deleted book; the UI says so.

**Files:**
- Create: `lib/audio/backup.ts` (pure pack/unpack + restore planning)
- Create: `components/storage/AudioBackup.tsx`
- Modify: `components/synthesis/AudioStudioDrawer.tsx` ("Where it lives" section, device books only)
- Test: `lib/audio/__tests__/backup.test.ts`

**Interfaces:**
- Consumes: `IndexedDbAudioStore.heldRenditions/get/put/deviceId` (Task 9), `GET /api/books/[id]/renditions` (Task 11), `POST /api/books/[id]/home { to: 'device', deviceId, label }` (Task 8), `deviceLabel` (Task 9).
- Produces:
  - `type BackupEntry = { chunkId: string; providerId: string; voiceId: string; durationMs: number; offset: number; length: number }`
  - `type BackupHeader = { format: 'audiobook-backup/1'; bookId: string; bookTitle: string; createdAt: string; entries: BackupEntry[] }`
  - `packBackup(header: Omit<BackupHeader, 'entries' | 'format'>, parts: { chunkId: string; providerId: string; voiceId: string; durationMs: number; bytes: Blob }[]): Blob` — layout: ASCII `ABBK1\n`, a 4-byte big-endian header length, the UTF-8 JSON header, then the MP3 bytes concatenated in entry order (Blob concatenation, never copied into one ArrayBuffer — a book is ~80–300 MB).
  - `readBackupHeader(file: Blob): Promise<BackupHeader>` — throws `BackupFormatError` on a bad magic, length or JSON.
  - `planRestore(header: BackupHeader, bookId: string, server: { chunkId: string; providerId: string; voiceId: string; durationMs: number }[]): { restore: BackupEntry[]; skipped: number } ` — throws `BackupMismatchError` when `header.bookId !== bookId`; restores only entries whose `(chunkId, providerId, voiceId)` exists in the server's list with the same `durationMs`.

- [ ] **Step 1: Failing tests** — two decisions:
  - A backup packed from three parts reads back the same header, and slicing each entry's `offset/length` yields that part's exact bytes (round trip).
  - `planRestore` refuses another book's backup, and skips an entry the server does not list for this book (a passage never generated here, or tampered with), restoring the rest.
- [ ] **Step 2: Run** — FAIL (module missing).
- [ ] **Step 3: Implement `lib/audio/backup.ts`** to the interfaces above, with the two error classes named `BackupFormatError` and `BackupMismatchError`.
- [ ] **Step 4: `AudioBackup` component**, shown in "Where it lives" only for a device book on its own device (or for `missing-here` / `elsewhere` presence, where Restore is the point):
  - `Save a backup` — packs every held passage of the book (all voices) and downloads `<book title> — audio backup.abk` (object URL, revoked after).
  - `Restore from a backup` — file input (`.abk`); reads the header; `planRestore` against `GET /api/books/[id]/renditions`; writes each planned slice with `store.put`; then `POST /api/books/[id]/home { to: 'device', deviceId, label }` (no reset) so this browser becomes the book's home; then re-reads presence. Progress uses the same byte bar as the transfer panel.
  - Copy: under Save, "Only this book, only this account. It won't bring back a book you delete." Refusals in plain words: "This backup is for “<title>”, not this book." / "This file isn't an audio backup."
- [ ] **Step 5: Nudge** — when a device book's run completes, the Studio's done line adds "Save a backup" as a quiet link (not a dialog).
- [ ] **Step 6: Run** `npx vitest run lib/audio`, `npm run typecheck`, `npm run build:verify` — exit 0. Commit: `feat: back up and restore a device book's audio`.

---

# Part 6 — Words, law and runbook

Branch: `docs/cloud-storage`

### Task 17: Privacy, terms, README, checklist

**Files:**
- Modify: `app/privacy/page.tsx` (or its source text in `lib/legal.ts`)
- Modify: `lib/legal.ts` (hosting line)
- Modify: `README.md` (§3 env, §7 backups, §8 runbook, Vercel section)
- Modify: `docs/pre-launch-checklist.md`, `docs/going-public.md`

- [ ] **Step 1: Privacy.** Replace any statement that audio never leaves the reader's device with: audio is stored where the reader chooses — in their browser, or on the service's server in the EU (Contabo) when they choose the cloud, up to 1 GB, deleted when they delete the book or move it back to their device. Book images are stored on the server.
- [ ] **Step 2: `lib/legal.ts` hosting line** names the host (server and storage) and Cloudflare (network), and the region chosen.
- [ ] **Step 3: README.**
  - §4 env: `LOCAL_STORAGE_DIR` required; `AUDIO_STORAGE` / `NEXT_PUBLIC_AUDIO_STORAGE` removed; `LIMIT_CLOUD_AUDIO_BYTES`, `LIMIT_DISK_FLOOR_BYTES` documented with defaults.
  - §7 backups: offsite copies include `LOCAL_STORAGE_DIR/images` (images cannot be recreated: the EPUB is not kept); `renditions/` is excluded (regenerable).
  - §8: the sweep cron line (from Task 13); after deploying Part 1, run `scripts/move-images-to-disk.mts` once.
  - Vercel section: no longer a working target (no disk); needs an S3 adapter.
- [ ] **Step 4: Checklist.** `docs/pre-launch-checklist.md` §0b gains: images backfilled and the `bytes` column dropped; sweep cron installed and one run's output checked; a move to the cloud and back rehearsed on the VPS; disk alert at 80%.
- [ ] **Step 5: Commit and push** (docs only: CI skips markdown; nothing to run)

```bash
git add app/privacy lib/legal.ts README.md docs
git commit -m "docs: cloud storage in the privacy policy, readme and checklist"
git push -u origin docs/cloud-storage
```

---

## Order and dependencies

Part 1 stands alone. Part 2 needs Part 1's `getFileStorage`. Part 3 needs Part 2's schema. Parts 4 and 5 need Part 3. Part 6 last. Each Part's branch is cut from `main` after the previous Part has been merged by the owner; if a Part must start before that, branch from the previous Part's branch and say so in the push message.
