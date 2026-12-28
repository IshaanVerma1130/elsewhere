# Browser Audio Storage and Export — Design

**Status:** proposed
**Date:** 2026-09-17
**Supersedes:** nothing. Extends `2026-09-12-epub-to-audiobook-design.md`.

## 1. Problem

Generated audio is written to server storage. On the Raspberry Pi that is a
filesystem directory and it works. On Vercel it does not work at all, in three
distinct ways selected by `LOCAL_STORAGE_DIR`:

- **Unset** — `getAdapters()` throws and every chunk returns 500.
- **`./storage`** — `EROFS` on a read-only filesystem. `storeRendition`'s catch
  marks the chunk **failed**.
- **`/tmp/storage`** — the worst case. Writes succeed, so the rendition row is
  inserted and the chunk goes `ready`, but the file is per-instance and
  ephemeral. Playback 404s while the database insists the audio exists, and
  because `hit()` consults only the database, pressing Generate again **skips
  those chunks permanently**. Only `npm run renditions:clear` recovers.

The obvious fix — implement the Supabase Storage adapter — solves deployment but
accepts a cost the project does not want: hosting every user's audiobook. At
64 kbps mono a single 80,000-word book is roughly 300 MB, and the Supabase free
tier is 1 GB.

There is a second, unrelated gap: there is no way to get a finished audiobook
*out* of this app. Four hours of generation produces something playable only
inside this web player.

This design addresses both, because each one makes the other tolerable.

## 2. Goals

- Make generation work on Vercel without hosting users' audio.
- Keep filesystem storage working unchanged on the Pi.
- Produce a portable single-file audiobook with chapter markers.
- Never let the UI claim audio exists where it cannot be played.
- Add no paid dependency and no recurring spend.

## 3. Non-goals

- **No Supabase Storage adapter.** This design removes the need for it. The
  `supabase` branch of `selectStorageKind` stays exactly as it is — configured,
  unimplemented, throwing a clear message.
- **No cross-device sync of audio.** Bytes generated on one device stay there.
  Export is the answer to "I want this on my phone", not replication.
- **No M4B.** It is the better audiobook container, but it needs AAC encoding
  and an MP4 muxer; `ffmpeg.wasm` is ~30 MB and a new runtime dependency.
- **No removal of the Gemini code paths.** See §4.

## 4. Decisions

| # | Decision | Rationale |
|---|---|---|
| 1 | `browser` becomes a third storage kind, alongside `local` and `supabase` | The Pi keeps filesystem storage and therefore keeps cross-device listening; Vercel uses the browser. Matches the project's swappable-adapter principle, and costs less than deleting a working adapter. |
| 2 | A device without the blobs shows chunks as **not generated** | Reuses the existing gap rendering in `Scrubber` exactly as-is. No third manifest state, no new UI vocabulary. |
| 3 | Export produces **one MP3 with ID3v2.3 chapter frames** | No new dependency; the frame walker already exists; readable by VLC, Overcast, Pocket Casts and Apple's players. |
| 4 | Gemini source code stays, unused | Removing it would touch 17 source and 13 test files — a larger diff than this feature. It is made unreachable by configuration instead (§5). |
| 5 | Chapter byte offsets are **written for real**, never `0xFFFFFFFF` | Measured: `0xFFFFFFFF` puts 14 false MPEG frame syncs inside the tag; real offsets put zero. See §11. |
| 6 | `fake-indexeddb` is added as a dev dependency | Free, MIT, dev-only. Without it the module holding a four-hour render is the one module with no test coverage. |

## 5. Storage mode selection

`AUDIO_STORAGE=browser` joins `LOCAL_STORAGE_DIR` and the `SUPABASE_*` pair as a
third **mutually exclusive** option in `selectStorageKind`
(`lib/adapters/index.ts:50`). Setting it alongside either of the others is a
configuration error, preserving the existing "exactly one backend" invariant and
the shape of its error messages.

```ts
export type StorageKind = 'local' | 'supabase' | 'browser'
```

`getAdapters()` returns `{ storage: null }` for the browser kind. Deliberately a
real `null` rather than a null-object that throws on use: `AudioStorage | null`
then propagates, and `tsc --strict` enumerates every call site that has to make
a decision. The compiler performs the audit instead of a grep.

### 5.1 Browser storage requires a browser TTS provider

This is the rule that makes decision 4 safe. `GeminiTtsProvider` remains
selectable via `TTS_PROVIDER=gemini`, and the server-side synthesis path
encodes MP3 bytes on the server (`lib/pipeline/synthesize.ts:203`) and writes
them through `deps.storage.put` (`lib/pipeline/synthesize.ts:212`). With
`storage === null` it has nowhere to put them.

So configuration validation must reject the combination at boot:

> `AUDIO_STORAGE=browser` requires `TTS_PROVIDER` to be `kokoro` or `mock`.
> The `gemini` provider synthesizes on the server and has no browser store to
> write to.

Failing fast at boot is what turns "we assume Gemini is unused" into something
enforced. The alternative — streaming Gemini's bytes back to the client for
storage — is a materially larger change and is out of scope.

## 6. Schema change

```
audio_renditions.storage_key : text NOT NULL  ->  text NULL
```

`NULL` means "this rendition's bytes are not on the server." The row still
exists and still carries `durationMs`, which matters more than it first appears:
`buildTimeline` uses it to size the slot (`lib/player/timeline.ts:48`), so even
a device holding no audio at all renders a **correctly proportioned scrubber**
rather than falling back to the 18 ms/char estimate.

Migrations are not run on deploy. This one is a manual step.

## 7. Server changes

### 7.1 `hit()` must not report a cache hit for a null storage key

`lib/pipeline/synthesize.ts:104`. Today `hit()` answers "already generated" from
the database alone. In browser mode a row exists with `storage_key = NULL`, so
without this change a second device would call `/prepare`, be told the audio
exists, and skip every chunk — reproducing the `/tmp` failure exactly.

`hit()` returns `null` when `existing.storageKey === null`. Consequences:

- `prepared.cached` is permanently `false` in browser mode. The client's local
  check becomes the only skip (§9).
- The unique-violation recovery at `lib/pipeline/synthesize.ts:451` stops being
  a false cache hit and becomes an **upsert** that refreshes `durationMs` on the
  existing row.

The rendition id is reused rather than reissued. Its only purpose is versioning
the audio URL (`hooks/useAudiobookPlayer.ts:14`), and browser mode does not use
that URL.

### 7.2 `storeRendition` splits on storage presence

`lib/pipeline/synthesize.ts:405`. With `storage === null` it skips `put` and
writes `storageKey: null`.

Because the client no longer uploads bytes, `POST /api/chunks/[id]/rendition`
takes `{ durationMs }` as JSON instead of an `audio/mpeg` body. This deletes:

- `assertMp3`
- the `content-length` pre-check and its 413
- the streaming body read with its running total against `MAX_RENDITION_BYTES`

Vercel's 4.5 MB request body cap stops being something this application has to
reason about.

`MAX_RENDITION_MS` validation stays. A client reporting a nonsense duration
corrupts the timeline for every chunk after it.

## 8. The browser store

`lib/audio/browser-store.ts` — an interface and one IndexedDB implementation.

```ts
export type HeldRendition = {
  chunkId: string
  bookId: string
  providerId: string
  voiceId: string
  durationMs: number
  bytes: Blob
}

export interface BrowserAudioStore {
  put(r: HeldRendition): Promise<void>
  get(chunkId: string, providerId: string, voiceId: string): Promise<Blob | null>
  heldChunkIds(bookId: string, providerId: string, voiceId: string): Promise<Set<string>>
  heldBookIds(): Promise<Set<string>>
  deleteBook(bookId: string): Promise<void>
  usage(): Promise<{ usedBytes: number; quotaBytes: number } | null>
}
```

One object store, `keyPath: ['chunkId', 'providerId', 'voiceId']`, with an index
on `['bookId', 'providerId', 'voiceId']` so the held set is a single index read,
and one on `bookId` alone so deleting a book clears every voice.

`renditionKey()` is **not** reused. It lives in `lib/pipeline/synthesize.ts:39`,
which imports `db`; importing it client-side would pull postgres into the
browser bundle. IndexedDB takes compound keys natively, so the slug/hash path is
unnecessary.

Bytes are stored as a **`Blob`**, not a `Uint8Array`. Browsers keep Blobs
out-of-line and `createObjectURL` consumes one without copying, which matters
when the working set is 300 MB.

## 9. Generation flow

`lib/synthesis/browser-runner.ts` gains `bookId` and `store` in its options —
both injected, so none of this needs a real IndexedDB to test.

1. `heldChunkIds(...)` is read **once** before the loop. Not per chunk: 448
   index reads during a run buys nothing when the set only grows by entries this
   loop itself adds.
2. Chunk already held → `done += 1`, emit `progress`, continue. `/prepare` is
   never called.
3. Otherwise `/prepare` → `provider.synthesize` → `encodeMp3` →
   `POST /rendition` with `{ durationMs }` → **then** `store.put(...)`.

### 9.1 Report before store

This order is load-bearing.

- **Store, then report.** A crash in between leaves bytes on disk with no server
  row. The next run's local check skips the chunk, so the server never learns,
  and that slot renders as an ungenerated gap **forever** with nothing to
  indicate why.
- **Report, then store.** A crash in between leaves a row with no bytes. The
  next run sees "not held", regenerates, and upserts.

One order is silently unrecoverable; the other is self-healing.

> **Invariant:** held locally ⟹ a rendition row exists on the server.

### 9.2 Quota parks the run

`put` throwing `QuotaExceededError` emits `{ type: 'quota' }` — the same event
the 429 path already emits (`lib/synthesis/browser-runner.ts:62`). The run parks
instead of failing 148 more times, and `SynthesisPanel` already renders that
state. It needs its own copy: "out of space on this device" is not "out of API
quota."

## 10. Playback

### 10.1 The hazard

`createObjectURL` is non-deterministic — two calls on the same Blob return two
different strings. `useAudiobookPlayer` uses the `src` string as an **identity
check** in four places:

| Line | Use |
|---|---|
| `hooks/useAudiobookPlayer.ts:89` | Has the current element's source changed? |
| `hooks/useAudiobookPlayer.ts:97` | Is the idle element already buffered with this file? |
| `hooks/useAudiobookPlayer.ts:138` | Does the preload target need reloading? |
| `hooks/useAudiobookPlayer.ts:239` | Is this `timeupdate` from a stale element? |

A freshly minted URL per call makes the last comparison permanently unequal.
Every `timeupdate` is discarded, and the scrubber freezes while audio plays —
a symptom that looks nothing like its cause.

> **Rule:** exactly one stable object URL per `(chunkId, providerId, voiceId)`,
> memoized for as long as it is in use.

### 10.2 Inject the resolver

`useAudiobookPlayer` takes `resolveSrc(chunkIndex): string | null` as a
parameter. `srcForChunk`/`audioUrl` become one implementation rather than a
hardcoded assumption:

- **Server storage:** today's pure function. Synchronous, always available.
- **Browser storage:** a blob-URL resolver.

Both return a stable string per chunk, so all four comparisons keep working and
the rest of the hook — double buffering, staleness guards, seek tolerance, error
recovery — is **unchanged**. That is the entire reason for this shape.

### 10.3 The blob-URL resolver

A hook holding `Map<chunkKey, string>` in React **state**, not a ref: when a URL
lands asynchronously, the element effect must re-run to pick it up.

It keeps URLs alive only in a window around the playhead — current, next, and
two behind — revoking and dropping anything older. Without that, 448 live object
URLs pin the whole ~300 MB book in memory across one listen. The eviction rule
is *never revoke a URL either element currently names*, which the current/next
window guarantees by construction.

`resolveSrc` stays **synchronous** because `hooks/useAudiobookPlayer.ts:239`
calls it inside an event handler. It returns `null` for a chunk whose Blob has
not been read yet; the element effect already handles null by returning early
(`hooks/useAudiobookPlayer.ts:88`), and the state update re-runs it when the read
completes. Seeking into a cold chunk costs one IndexedDB read.

### 10.4 The `generated` overlay

A pure function in `lib/player/timeline.ts`:

```ts
export function overlayLocal(timeline: Timeline, heldChunkIds: Set<string>): Timeline
```

It flips `generated: true` on held slots. Because `nextGeneratedIndex`,
`seekTo`'s skip-over-gaps branch (`hooks/useAudiobookPlayer.ts:329`), the
`ended` handler and `Scrubber` all read that one boolean, overlaying it corrects
every one of them at once. No component below the book page needs to know
browser storage exists.

### 10.5 Regeneration invalidation

A regenerated chunk overwrites its record, but a cached object URL still points
at the old Blob — the blob-mode twin of the `?v=renditionId` bug already fixed
once in this codebase. The runner takes an `onStored(chunkId)` callback that
drops that chunk's cached URL.

## 11. Export

Client-side, on the main thread, with a progress indicator.

### 11.1 Measured facts

A probe against `@breezystack/lamejs` at the production settings (24 kHz, mono,
64 kbps) established:

- **No Xing/Info header is emitted.** Output is pure audio frames; nothing needs
  stripping, and there are no stray info frames to concatenate.
- **Concatenation is exact.** Four clips measuring `[2064, 1560, 3048, 864]` ms
  individually sum to 7536 ms, and walking the concatenated file returns
  7536 ms. Chapter offsets derived from stored `durationMs` are exact, not
  approximate.
- **`0xFFFFFFFF` byte-offset fields put 14 false MPEG frame syncs inside the
  tag. Real byte offsets put zero.**

### 11.2 Memory

`new Blob([tagBytes, ...chunkBlobs])` accepts Blobs directly; the browser keeps
disk-backed pieces on disk and assembles lazily. A 300 MB export never
materializes 300 MB of `Uint8Array`. Reading 448 records yields 448 Blob
*references*.

### 11.3 The tag

ID3v2.3, prepended. Frame sizes are **plain big-endian uint32**; the tag header
size is **syncsafe**. (In 2.4 both are syncsafe. Mixing the two produces a tag
players silently ignore — a working audio file with no chapters and no error.
`lib/audio/mp3.ts:55` already reads a syncsafe tag header correctly and is the
reference to match.)

Frames written:

- `TIT2` — book title
- `TPE1` — author
- `TALB` — book title
- `CTOC` — element ids of every chapter, ordered
- `CHAP` × n — start/end ms, start/end byte, and a nested `TIT2` chapter title

Byte offsets are real file offsets, per decision 5.

**Two-pass construction.** Offsets include the tag's own length, which appears
circular but is not: every field is fixed-width, so the tag is byte-identical
whichever values it holds. The probe confirms this — 179 bytes with placeholders
and 179 bytes with final offsets. Build once with zeros to learn the length,
rebuild with `tagLength + chunkOffset`.

### 11.4 Both storage modes

Export reads through a `bytesForChunk(chunkId)` seam: browser mode returns the
stored Blob, server mode `fetch`es `/api/audio/...`. The same injection idea as
`resolveSrc`, so the Pi gets export too.

### 11.5 Partial books

Chunks with no available audio are omitted rather than blocking export, behind
an upfront count: *"12 of 448 chunks have no audio on this device and will be
skipped."* Chapter offsets sum only included chunks, so the markers describe the
file that actually exists.

Output filename: `<Title> - <Author>.mp3`, delivered via an anchor download.

## 12. Failure modes

**IndexedDB unavailable** (private windows, blocked site data). Fail once,
loudly, *before* the run starts — generation in browser mode without a store is
unrunnable, and 448 identical failures is not a better way to say so. Playback
degrades to "nothing generated", which is accurate. This follows the
swallow-and-continue pattern at `lib/synthesis/interrupted-run.ts:31`, but with
a visible message, because the stakes are four hours rather than one dismissed
offer.

**Safari's eviction.** WebKit deletes all script-writable storage after 7 days
without interacting with the site. `navigator.storage.persist()` is requested
once on the first successful write and its outcome logged, but it is best-effort
on every engine. Export is the real mitigation. The UI states plainly that audio
is stored on this device.

**Orphans.** Deleting a book calls `store.deleteBook(bookId)`. A book deleted on
another device leaves its blobs behind forever, so library load sweeps held book
ids against the server's list and drops the difference — one index read against
a leak nothing else would ever surface.

**Voice switching.** Renditions are keyed by voice, so a second voice doubles
the footprint. `deleteBook` clears every voice.

**Cleared site data.** Everything is gone and there is no server copy. This is
the accepted cost of the design; export is the only mitigation, which is why it
ships alongside rather than after.

## 13. Testing

`fake-indexeddb` is added as a dev dependency so the IndexedDB implementation is
covered rather than merely thin.

Unit-tested:

- `overlayLocal` — held ids flip `generated`; unheld slots untouched; slot widths
  and `startMs` unchanged.
- The ID3 builder — round-trip parse of every frame; two-pass length stability;
  and an assertion that the tag contains **zero** byte pairs matching
  `0xFF` + `(b & 0xE0) === 0xE0`. The probe finding becomes a regression test.
- Chapter offset computation — offsets from summed `durationMs`, including a book
  with omitted chunks.
- The runner — skips held chunks without calling `/prepare`; reads the held set
  once; reports before storing; parks on `QuotaExceededError`.
- The blob-URL resolver — URL stability across repeated calls, revocation
  outside the window, invalidation via `onStored`.
- `browser-store` against `fake-indexeddb` — compound keys, both indexes,
  `deleteBook` across voices.
- `selectStorageKind` — the browser kind, and the Kokoro requirement in §5.1.
- `storeRendition` with `storage: null` — writes `storageKey: null`, upserts on
  conflict, still validates duration.
- `hit()` — returns null for a null storage key.

Not unit-tested, verified manually:

- That a real player renders the chapter markers. The probe validates the
  builder against its own parser, which is self-consistency, not proof. The
  verification step is dropping a real export into Apple Books and VLC.

## 14. Sequencing

1. Export, in server-storage mode, against the existing `./storage` books.
   Useful on its own and independently shippable.
2. Schema + server changes (§6, §7).
3. The browser store and generation flow (§8, §9).
4. Playback (§10).
5. Wire export's `bytesForChunk` to the browser store (§11.4).

Export lands first deliberately. Browser-only storage without an escape hatch
means a four-hour render existing in exactly one browser profile with no way
out.

## 15. Open questions

None blocking. Two items are verification steps rather than decisions: real
player rendering of the chapter tag (§13), and observed memory behaviour of a
300 MB `Blob` assembly on the lowest-spec device that will run it.
