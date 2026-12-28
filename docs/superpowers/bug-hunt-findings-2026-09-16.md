# Whole-codebase bug hunt — findings ledger

Two independent read-only hunts (client surface; pipeline/server) over
`feat/foundation-and-ingestion` @ `0ec1e43`, plus follow-up verification.
23 findings. This file is the durable record; the hunts themselves left no
commits.

Status column is updated as each is addressed.

## Wave 1 — affects the next generation run

| # | Sev | Where | Finding | Status |
|---|-----|-------|---------|--------|
| C1 | Important | `hooks/useAudiobookPlayer.ts:178` | Stale-`timeupdate` guard covers the ref-swap path but not the seek path; a pre-seek `timeupdate` writes the old chunk's offset under the new chunk's index |Fixed 95556e5 |
| C2 | Important | `components/player/PlayerBar.tsx:37` | `liveEntries` frozen at page load; audio generated during the session is invisible until a full reload |Fixed 95556e5 |
| C3 | Important | `hooks/useAudiobookPlayer.ts:161` | No `error` listener on either `<audio>` element; one failed MP3 fetch wedges the session with no log |Fixed 95556e5 |
| C4 | Important | `components/player/PlayerBar.tsx:161` | Voice change while playing: offset is zeroed at click, then the old element's `timeupdate` puts it back before the new manifest lands |Fixed 95556e5 |
| C5 | Important | `lib/adapters/tts/kokoro-worker-loader.ts:63` | `request()` never observes the worker's `error` event and has no timeout; a dead worker hangs the panel forever |Fixed 287636b |
| C6 | Important | `lib/adapters/tts/kokoro.ts:330` | `raceAbort` cancels the wait, not the work: a stopped chunk runs to completion, and the next Generate shares the singleton worker |Fixed 287636b |
| P5 | Important | `lib/audio/mp3.ts:6` | Stored duration is raw PCM duration, ~62 ms short of the encoded MP3 per chunk (measured: 21912 actual vs 21850 stored) — ~27 s drift over the book |Fixed 287636b |

## Wave 1 — server / storage

| # | Sev | Where | Finding | Status |
|---|-----|-------|---------|--------|
| P4 | Important | `lib/pipeline/ingest.ts:145` | `deleteBook` cascades rows but never calls `storage.delete`; ~80 MB per book orphaned and unreachable |Fixed 27ed1dd |
| P6 | Important | `app/api/audio/[key]/route.ts:44` | Bare `catch` turns an unmounted disk or DB fault into an indistinguishable 404 with nothing logged |Fixed 27ed1dd |
| P7 | Minor | `app/api/chunks/[id]/rendition/route.ts:25` | `voice` unbounded here (64/100/none across three endpoints); a long value fails `writeFile` and marks a healthy chunk `failed` |Fixed 27ed1dd |
| P9 | Minor | `lib/log/redact.ts:89` | The `value instanceof Error` branch bypasses value-level string redaction (unreachable today) |Fixed 27ed1dd |
| P10 | Minor | `app/api/logs/route.ts:80` | A JSON body of `null` returns 500 instead of 400 |Fixed 27ed1dd |

## Wave 2 — Gemini path (latent; user is on Kokoro)

| # | Sev | Where | Finding | Status |
|---|-----|-------|---------|--------|
| P1 | Critical | `lib/adapters/tts/limiter.ts:90` | `maxIntervalMs` 60 s exceeds the 45 s wait budget; three 429s wedge the limiter permanently with zero API calls. Module state, survives until restart |Fixed 948da75 |
| P2 | Important | `lib/adapters/tts/gemini.ts:76` | `extractAudio` returns only the first `inlineData` part and silently discards the rest |Fixed 948da75 |
| P3 | Important | `lib/adapters/normalizer/gemini.ts:75` | A swallowed normalizer failure is persisted and stamped `normalizerId: 'gemini'` — lying in the column that exists to identify degraded rows |Fixed 948da75 |
| P8 | Minor | `lib/adapters/tts/gemini.ts:139` | Two throws sit outside the `try` that promises only declared error types |Fixed 948da75 |
| P11 | Minor | `lib/adapters/tts/gemini.ts:9` | Sample rate hardcoded to 24000; the response's declared `rate=` is ignored |Fixed 948da75 |

## Wave 3 — client polish

| # | Sev | Where | Finding | Status |
|---|-----|-------|---------|--------|
| C7 | Minor | `app/books/[id]/page.tsx:100` | Reader builds its timeline from the server manifest while the player uses `liveEntries`; after a voice change the highlight uses the old voice's durations |Fixed (wave 3) |
| C8 | Minor | `components/player/Scrubber.tsx:58` | Controlled range fights the user mid-drag; every intermediate value is a full chunk `load()` |Fixed (wave 3) |
| C9 | Minor | `hooks/useAudiobookPlayer.ts:30` | `elapsedMs` is dead state written 4–8×/s — a second copy of the store's truth |Fixed (wave 3) |
| C10 | Minor | `hooks/useAudiobookPlayer.ts:68` | Every cross-chunk seek discards the already-buffered `nextRef` and re-downloads |Fixed (wave 3) |
| C11 | Minor | `components/player/PlayerBar.tsx:118` | Beacon fires on becoming visible too; `usePlayerStore` is a cross-book singleton that is never reset |Fixed (wave 3) |

## All 23 addressed

Waves 1, 2 and 3 are complete. Every fix carries a test that fails when the
fix is reverted; where a first attempt at such a test passed against both
versions, it is noted in the commit and the test was rewritten rather than
kept.

One gap recorded in wave 1 is now closed as a side effect: the running
head's mark row was a page-load snapshot because `liveEntries` lived inside
`PlayerBar`. C7 lifted that into a shared context, so the running head, the
reader and the transport now read one copy.

## Known gaps accepted while fixing these

- **A worker reaped by the browser under memory pressure fires no event**, so
  C5's `error` listener does not catch it. Only a timeout would, and there is
  no measurement to set one from: inference is ~7s a segment on this machine
  but tens of seconds under a WASM fallback, and a threshold guessed too low
  aborts work that was fine. Recorded rather than papered over with a number.
- **Existing `audio_renditions.duration_ms` rows keep the short values.** No
  backfill was written because the book is being regenerated from scratch, so
  P5's fix lands ahead of the data.

## Not a finding

- **P12** — two read-then-write windows (`addChapters` index allocation;
  concurrent normalization at two voices). Safe today because the only caller
  is sequential. Neither hunt could construct a trigger through the UI.
  Recorded, not fixed.

## Checked and found clean

Every book/chunk/rendition/position/settings query is `userId`-scoped and
returns not-found rather than forbidden. Path traversal is closed
(`assertSafeKey` + `path.resolve` prefix check). The chunking arithmetic was
verified against all 448 live rows: `char_end - char_start` matches text
length everywhere, sentence offsets start at 0 and end at text length, and
`max(word_count)` is exactly the 250 bound. Timeline boundary handling,
highlight apportionment, and the reader's tiling walk are all correct.
