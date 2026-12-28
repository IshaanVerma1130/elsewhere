# Cloud audio storage, and images off Postgres

Date: 2026-09-24. Status: design approved in conversation, awaiting review of
this document.

## Why

Audio lives only in the browser that generated it (decided 2026-09-17, when
the app had no server able to hold it). Production is now a Contabo VPS with
100 GB of disk, so a reader can generate on a laptop and **listen anywhere**
if the audio is on the server. Separately, extracted EPUB images are stored
as `bytea` in Postgres; measured on the development database they are 66 MB
of an 85 MB database (78%), about 13 MB a book, and they would make every
nightly `pg_dump` and every restore gigabytes long at 100 users.

## Decisions

| | |
|---|---|
| Book limit | 5 books per account, enforced by the server at upload. Accounts already over it keep their books. |
| Cloud limit | 1 GB of **audio** per account, enforced by the server. Images and text are covered by the book limit. |
| Where audio lives | **One place per book**: the cloud, or one named device. Never both, no cache. |
| Switching | **Per book, all or nothing.** A move is admitted only if the whole book fits, and the book changes home in one transaction once every chunk is confirmed at the destination. |
| New audio | Chosen once, while a book has no audio yet; cloud is the default when the estimate fits. After that every run writes to the book's home. |
| Moving off the cloud | Into this browser's storage; read-along keeps working. |
| Serving | The app streams byte ranges from disk. No Nginx, no `X-Accel-Redirect`. |
| Images | Out of Postgres onto disk, as they are. No resizing. |
| Offline for cloud books | Not in this version. |
| Offsite backups | Images yes (the EPUB is not retained, so they cannot be recreated); audio no (it can be regenerated). |

Rejected along the way:
- **Garage** (self-hosted S3): on one machine it replicates nothing and adds a
  service. An S3 adapter pointed at Cloudflare R2 is the next step if the disk
  runs short.
- **Nginx with `X-Accel-Redirect`**: a second reverse proxy beside Caddy, two
  serving paths to test, for files of ~50 KB (images) and ~0.5–1 MB (audio
  chunks) at ~8 KB/s per listener. Caddy's `handle_response` can do the same
  hand-off later if a measurement ever asks for it.
- **Per-chunk homes** and **cloud as a mirror of the device**: both let a book
  be half in one place, which is the state this design exists to prevent.

## Invariants

1. **A book's audio has exactly one home** at every instant: `books.audio_home`.
2. **The home changes only as a whole book**, in one transaction, and only when
   the destination demonstrably holds every chunk.
3. **Nothing is deleted from the source until the home has changed.**
4. **The server's record is the truth.** A browser is never trusted to report
   what it holds; it checks itself against the server's list.
5. Every query stays scoped by `userId`; another user's book, chunk, image or
   file answers **404**, never 403.
6. Durations, rendition keys and the timeline do not change. This moves bytes,
   not time.

## 1. Limits

`limits()` in `lib/limits.ts` already reads `LIMIT_BOOKS` (5) from the
environment on every call; it gains `LIMIT_CLOUD_AUDIO_BYTES` (1 GiB) and
`LIMIT_DISK_FLOOR_BYTES` (10 GiB) the same way, so a paid tier can later
replace them with a per-user lookup.

- **Book cap**: already built (`limits().books`, `LIMIT_BOOKS`, checked in
  `createBook`, answered 429 with "This account holds its limit of 5 books.
  Delete one to add another."). Nothing to add.
- **Cloud quota**: `used = stored + reserved`, where
  - `stored` = sum of `audio_renditions.size_bytes` for renditions of the
    user's books whose `audio_home = 'cloud'` and whose `reservation_id` is
    null;
  - `reserved` = sum of `storage_reservations.bytes` for the user's live
    reservations.
  Bytes uploaded under a reservation (`reservation_id` set) belong to it, not
  to `stored`, until the reservation settles, so nothing is counted twice.
- **Disk floor**: a reservation is refused while the storage volume has less
  than `DISK_FLOOR_BYTES` free (`fs.statfs`), with a message that names the
  server, not the reader, as the problem. A full disk stops Postgres, which
  would take every book down, not only audio.

Capacity: after the OS, Postgres and local backups, ~75–80 GB is left for
audio: about 75 readers who fill their full gigabyte, realistically a few
hundred accounts.

## 2. Data

Migrations apply to `DATABASE_URL` **and** `DATABASE_URL_TEST`. Drops and adds
go in separate `drizzle-kit generate` runs so it never prompts about a rename.

`books`
- `audio_home text` — `'cloud' | 'device' | null` (null: no audio yet).
- `audio_device_id text`, `audio_device_label text` — set when the home is a
  device, e.g. `"Chrome on macOS"`.

`audio_renditions`
- `size_bytes integer` — set when the file is stored on the server.
- `reservation_id text` (fk to `storage_reservations`, set null on delete) —
  set while the file was uploaded under a reservation that has not settled.
- `storage_key` keeps its meaning: non-null means the file is on the server.

`storage_reservations` (new)
- `id`, `user_id` (fk, cascade), `book_id` (fk, cascade, **unique**),
  `kind` `'move-to-cloud' | 'generate-to-cloud'`, `bytes bigint`,
  `device_id` (the browser uploading), `expires_at timestamp`, `created_at`.
- A second device cannot start a cloud run on a book that already has one:
  the unique book id answers `409 busy`.
- One live reservation per book.

`book_images`
- add `storage_key text`; `bytes` becomes nullable, then is dropped in a later
  migration once every row has been written to disk.

Device identity: each browser makes a random id on first use and keeps it in
IndexedDB (a new `meta` store). Clearing the site's data wipes it along with
the audio, which is exactly the signal §8 relies on. The label is derived from
the user agent.

## 3. On disk

Under `LOCAL_STORAGE_DIR`:
- `audio/…` — the existing `renditionKey()` layout, unchanged.
- `images/<bookId>/<sha256(href)[0:16]>.<ext>` — named from the image's
  path inside the EPUB rather than its row id, because the key must be known
  before the row is inserted (the file is written first), and a retried
  upload of the same picture then overwrites the same file instead of
  leaving an orphan beside it.
- `.incoming/` — temporary files, on the same filesystem so a rename is atomic.

`LOCAL_STORAGE_DIR` becomes required on every deployment. This retires Vercel
as a deployment target until an S3 adapter exists; the README's Vercel section
says so.

## 4. Moving a book to the cloud

1. **Reserve.** The client sums the book's held bytes from IndexedDB and asks
   `POST /api/books/[id]/reservation { kind: 'move-to-cloud', bytes }`. The
   server takes a per-user advisory lock (`pg_advisory_xact_lock`) so two
   requests cannot both fit into the same free space, then checks
   `used + bytes ≤ quota` and the disk floor.
   - Fits → `201 { reservation }`, `expires_at = now + 7 days`.
   - Does not fit → `409 { error: 'quota', needed, free }`. Nothing else
     happens; the book is untouched.
2. **Upload** every held chunk through the upload queue (§7). Each upload is
   checked against the reservation: staged bytes for the book plus the
   incoming chunk must not exceed `reservation.bytes`. Each successful upload
   extends `expires_at` by 7 days.
3. **Flip.** When the queue has nothing left for the book, the client calls
   `POST /api/books/[id]/home { to: 'cloud' }`. In one transaction the server
   checks that **every** rendition row of the book has a `storage_key`, then
   sets `audio_home = 'cloud'`, clears the device fields, clears
   `reservation_id` on the book's renditions and deletes the reservation.
   If any row lacks a key → `409 { error: 'incomplete', missing }` and the
   client re-queues those chunks.
4. **Clean up.** Only after the flip succeeds does the client delete the
   book's IndexedDB copies.

Until step 3, the book is a device book: it plays from this browser, and other
devices show it as uploading (§8).

**Interrupted** — power, network, a closed tab: the device still holds every
chunk and the reservation still stands. The queue resumes the next time the
app is open in any tab.

**Abandoned** — no upload for 7 days: the nightly sweep deletes the staged
files, clears their `storage_key`s and deletes the reservation. The book was a
device book throughout. (An abandoned *generate* reservation is settled
instead: its book is already a cloud book and what arrived is real.)

**Cancelled** by the reader: the same clean-up, immediately.

## 5. Moving a book to this device

1. The client checks `navigator.storage.estimate()` has room for the book's
   `size_bytes` total, and asks `navigator.storage.persist()`.
2. It downloads every chunk into IndexedDB and checks each blob's size against
   `size_bytes`. A mismatch is retried, then reported.
3. `POST /api/books/[id]/home { to: 'device', deviceId, label }`: in one
   transaction the server sets `audio_home = 'device'`, the device fields, and
   `storage_key = null` on every rendition; after commit it deletes the files.
   A failed delete is left to the sweep: the row no longer points at it.
4. **Interrupted**: the book is still a cloud book and plays everywhere;
   running the move again skips chunks already held.

The server cannot verify what a browser holds, so step 3 trusts the client
that asks. The only thing at risk is the reader's own audio, and the client
calls it only after step 2 has verified every size.

## 6. Generating straight to the cloud

**Where new audio goes is decided once, when a book has no audio yet.** After
that, every run writes to the book's home; changing it is a move (§4, §5).
This keeps a run from ever producing audio in a second place.

Audio waiting on the device to upload is **in transit**, not a second home:
the book's home is already the cloud. The device keeps its copies until the
run's reservation settles (every passage confirmed), then deletes them
together, so the book plays without a gap on this device throughout.

The size is unknown until the audio exists, so every run on a cloud book
reserves an **estimate**: the characters of the chunks in the run × 506 bytes
(measured: 15.8 characters per second of audio at 64 kbps = 8,000 bytes per
second), plus a 15% margin. The server computes it; the client does not
supply it.

- Does not fit → the Studio says so before the run starts, with the numbers.
  On a book with no audio yet it offers "Store on this device" instead.
- On a book with no audio yet, a reservation that fits sets
  `audio_home = 'cloud'` in the same transaction.
- Each chunk is written to IndexedDB flagged `pending`, then uploaded (§7)
  with `reservation_id` set. The book plays from this browser while
  generating; other devices play what has arrived.
- When the run ends, completed or stopped, and the queue has drained, the
  reservation **settles**: `reservation_id` is cleared on its renditions (they
  become `stored`) and the reservation row is deleted, releasing whatever the
  estimate over-counted.
- If the estimate falls short, the upload that would exceed it answers
  `409 { error: 'reservation-exceeded' }`. The run **pauses** and offers:
  free space and resume, or move the book to this device (§5, which brings the
  uploaded part down). It cannot finish split.

## 7. The upload queue

`lib/audio/upload-queue.ts`, mounted once from the app layout, so any open tab
drains it.

- **Source**: IndexedDB renditions flagged `pending: true` (schema v2 of the
  store adds the flag and the `meta` store).
- **One tab at a time**: the queue holds a Web Lock (`navigator.locks`,
  `'audio-upload'`), so two tabs never upload the same chunk.
- **Wakes** on app start, on `online`, on `visibilitychange` to visible, and
  when a chunk is written. Two uploads in flight.
- **Transport**: `XMLHttpRequest`, for `upload.onprogress` (fetch has no upload
  progress). The request carries `x-expected-bytes`.
- **Retries** back off from 1 s to 60 s. `409 quota` / `reservation-exceeded`
  stop the queue for that book and surface in the Studio; `404` drops the
  entry (the book was deleted).
- **Idempotent**: re-sending a chunk replaces it; the server upserts by
  `(chunk, provider, voice)`.

Server side, `POST /api/chunks/[id]/rendition` in cloud mode:
1. Read the body with the existing running-total cap (a passage is under
   ~1 MB).
2. Reject unless the total equals `x-expected-bytes` (a cut connection leaves
   a short body) and the bytes pass the existing MP3 validation.
3. Check the reservation (§4.2, §6).
4. `storage.put` writes to `.incoming/<uuid>` and renames into place — atomic,
   so a half-written file never exists under a real key — then the row is
   upserted with `storage_key`, `size_bytes` and `reservation_id`.
5. A crash between the rename and the upsert leaves a file with no row, which
   the sweep removes.
6. Answer `{ sizeBytes }`. The client removes the passage from its outbox
   only when it matches.

## 8. Knowing what is really there

Checked when a book opens, against the server's list of renditions:

| Situation | What the reader sees |
|---|---|
| Device book, on its device, all present | Normal. |
| Device book, on its device, some missing (the browser evicted or cleared them) | "40 passages were cleared from this browser." → Regenerate them. |
| Device book, another device, **or** its own device after site data was cleared (the id is gone too) | "This book's audio is in Chrome on macOS." → Generate it here instead: the server deletes the book's rendition rows and makes this device the home, and the book generates from scratch. |
| This browser still holds audio for a book whose home is now elsewhere | "This book now lives in the cloud / in Firefox on Windows." → Free this browser's copy (the orphan sweep in `OrphanSweep` offers it). |
| Moving to the cloud | "Uploading from Chrome on macOS · 37 passages left". |
| Cloud book | The server's record is the truth; a file the sweep found missing shows as not generated. |

## 9. Serving files

`/api/audio/[key]` and `/api/images/[id]` keep their ownership checks and
404s. Both `stat` the file and stream it with `createReadStream`: a `Range`
request reads only the requested bytes, never the whole file. Cache headers
are unchanged. Device-home audio is not served; the browser plays it from
IndexedDB as today.

## 10. Images off Postgres

1. Migration: add `book_images.storage_key`; make `bytes` nullable.
2. Ingest writes new images to disk and stores the key; `bytes` stays null.
3. `scripts/move-images-to-disk.ts`, run once per database: write each row's
   bytes to disk, set its key, null its bytes. Safe to re-run.
4. Reads come from disk.
5. A later migration drops `bytes`.

The nightly `pg_dump` shrinks from ~85 MB to ~20 MB on the development data.
The offsite backup adds `LOCAL_STORAGE_DIR/images`.

## 11. The nightly sweep

`scripts/storage-sweep.ts`, run by cron on the VPS:
- Expired reservations → delete staged files, clear their keys, delete the row.
- `.incoming/` files older than a day → delete.
- Files under `audio/` or `images/` no row points at → delete.
- Rows whose file is missing → clear `storage_key`, log `storage.file.missing`.

## 12. What the reader sees

Mode: **Operate**, inside the established printed world (DESIGN.md). The
series colours keep their meanings: Cut orange is work in progress, Ready
green is done, Reading blue is "this one", Failed crimson is only for
failure. Not fitting is not a failure: it is drawn, and stated in ink.

### The storage band (Studio, new "Where it lives" section; /settings)

A single horizontal band, the product's own vocabulary:
- **Stored**: solid ink.
- **Reserved**: Cut orange with a fine diagonal hatch, which reads as
  "promised, not yet printed". The hatch drifts slowly only while an upload is
  moving, and stops when idle or offscreen.
- **Free**: sunk ground.
- A ruled legend beneath, one line: `Stored 412 MB · Reserved 120 MB · Free 468 MB`,
  with the total `of 1 GB` at the right.

**The fit preview**: when a reader considers a move, this book appears as an
outlined Reading blue segment appended after Reserved. If it fits, it sits
inside the band. If not, it runs past the band's end, with a notch at the
1 GB mark, and the line beneath says
`Needs 300 MB · 230 MB free. Free up 70 MB to move it.` with a link to the
list of cloud books. The reader sees why before tapping anything.

**The focal moment: reserved becomes stored.** When a move flips, the hatched
Reserved segment is printed solid left to right (the `.m-print` wipe, 820 ms).
This is the band's one authored beat, and it is the product's existing focal
motion, ink laid across a band, applied to the moment it describes.

### Choosing a home

- Studio, Generate section, only while the book has no audio yet:
  `Store in [Cloud] [This device]`, a two-segment control. Under Cloud:
  `About 230 MB · 468 MB free`. If the estimate does not fit, Cloud is
  disabled and the line says why. Once audio exists the control is replaced
  by the home's glyph and name, and every run writes there.
- Studio, "Where it lives": the current home with its glyph (cloud, laptop),
  and one action, `Move to the cloud` or `Move to this device`, which expands
  an inline confirmation (not a dialog) carrying the fit preview and one
  plain sentence about what happens:
  - to cloud: "Plays on any device you sign in on. This browser's copy is
    removed once every passage is safely uploaded."
  - to device: "Plays only in this browser and doesn't sync. The browser can
    clear it; you'd need to generate it again."
- /settings gains "Cloud storage": the band, and a ruled list of cloud books
  with their sizes and `Move to this device` / `Delete audio` on each. This is
  where "free up 70 MB" leads.

### Backing up a device book (added 2026-09-24)

A device book's audio is lost when the browser's site data is cleared. The
Studio offers, for device books, **Save a backup** (one `.abk` file of the
book's passages) and **Restore from a backup**. Restore writes the passages
back into this browser and makes it the book's home.

Deliberately narrow: audio only, for a book already in this account, and
each passage is restored only if the server lists it for this book with the
same duration. So it restores only what the reader already generated, can't
be used in another account, can't stand in for a book, and can't cycle
books past the 5-book cap (a re-upload gets new ids). It does not recover a
deleted book, and the Studio says so.

### The transfer panel

Shown in the Studio while a book is moving, in either direction.

- **Header line**: `Moving to the cloud · 182 of 300 MB · about 3 min left`.
  The time appears only after 10 seconds of measured throughput, and is
  rounded to the minute.
- **Byte bar**: the existing progress bar, filling by `scaleX` from the left.
- **Where it is in the book**: the chapter breadcrumb of the current passage,
  `Part Two › 4 · The Harbour`, from `chapters.depth`. When the chapter
  changes, the new title wipes in from the left (`.m-print`) as the old one
  fades: chapters are bands, and bands print left to right.
- **The roll**: a three-line window of passages, clipped by a mask that fades
  to nothing at its top and bottom edges.
  - Above: the passage just finished, dimmed, with a drawn tick.
  - Middle: the passage uploading now, full ink: `Passage 212` in Archivo, then
    its first words in Literata italic (`It was the best of…`), with a hairline
    under it that fills left to right with that passage's upload progress.
  - Below: the next passage, dimmed.
  - When the middle passage is confirmed, its tick draws, then the column
    rolls up one line: the top line fades upward and out, the middle rises and
    dims, the next rises into the middle, and a new one fades in from below.
    380 ms, `--ease-out`, Web Animations API so a roll can be interrupted
    cleanly.
  - **Never strobes**: each line holds at least 350 ms. If uploads outrun
    that, the roll speeds to 220 ms, and past a backlog of three it skips
    ahead with a small `+12` marker instead of queueing animations.
- **States**:
  - Offline: the roll freezes; the middle line reads `Waiting for a
    connection` beside a Paused ochre dot, and resumes by itself.
  - Reopened after an interruption: `Resuming · 37 passages left`.
  - Quota or estimate exceeded: the roll stops, and the panel states the
    choice (§6) in two buttons.
  - Done: the band's print (above), then `In the cloud. Plays on any device
    you sign in on.`, then the panel leaves through `usePresence`.
- **Controls**: `Pause` / `Resume`, and `Cancel`, which says what it does:
  `Cancel · keeps the book on this device`.

**Ambient elsewhere** (generation is a background fact, and so is this):
- The head's Studio chip shows an upward cloud glyph and the count left, as it
  does for generation.
- A library card shows the home glyph beside its progress line, and a hatched
  line while uploading.

### Motion rules this adds to DESIGN.md

- **The Roll Rule** — an exception to the One Direction Rule, stated as one: a
  queue consumed in reading order rolls up, the way the page moves under the
  narration. Only the transfer roll does this.
- The hatch drift is the only loop, and it stops when idle, hidden or
  offscreen.
- **Reduced motion**: the roll becomes a crossfade in place, wipes become
  fades, the hatch holds still. The tick, the colours and the numbers remain.

### Accessibility

- The byte bar is a `progressbar` with `aria-valuetext` in megabytes.
- A polite live region announces chapter changes and every 10%, never every
  passage.
- The roll is `aria-hidden`; it restates the progress bar visually.
- The band's segments are named in the legend text, never by colour alone.
- The home control is a real radio group, reachable by keyboard.

### Phone

The Studio sheet carries all of it in one column. Roll lines truncate to one
line; the breadcrumb truncates from the left, keeping the chapter. The band
and legend span the full width.

## 13. Errors

| Condition | Response | Reader sees |
|---|---|---|
| Upload over the book cap | 429 (exists) | "This account holds its limit of 5 books. Delete one to add another." |
| Reservation does not fit | 409 `quota` + `needed`, `free` | The fit preview and "Free up N MB" |
| Disk below floor | 503 `server-full` | "The server is short of space. Your book is unchanged." |
| Upload exceeds its reservation | 409 `reservation-exceeded` | Paused run with its two choices |
| Short or corrupt body | 400 | Nothing; the queue retries |
| Flip with chunks missing | 409 `incomplete` + ids | Nothing; the queue re-sends them |
| Another user's book or file | 404 | — |

## 14. Testing

Few tests, each on a decision the code makes:
- A reservation that does not fit is refused and changes nothing.
- Two concurrent reservations cannot together exceed the quota (the lock).
- The flip is refused while any rendition lacks a key.
- A settled reservation's bytes move from `reserved` to `stored`, and the
  over-estimate is released.
- A body shorter than `x-expected-bytes` leaves no file and no row.
- An interrupted queue resumes and uploads only what is still pending.
- The sweep releases an expired reservation and deletes its staged files.
- The open-time check reports chunks missing from this browser.
- Range requests return exactly the requested bytes from disk.
- The auth-coverage test keeps covering the new routes (404 for others' rows).

## 15. Delivery, one branch each

1. Images to disk, and streaming range reads.
2. Limits, schema (`audio_home`, `size_bytes`, reservations), quota routes.
3. Cloud mode for the rendition route, and the upload queue.
4. Moves in both directions, the flip, the sweep, the open-time check.
5. The storage band, fit preview, transfer panel and roll, ambient states.
6. Privacy policy, the `lib/legal.ts` hosting line, README (env, backups,
   Vercel), pre-launch checklist, DESIGN.md motion rules.

## Out of scope

Offline playback of cloud books; an S3/R2 adapter; image resizing; paid
tiers (only the constants are shaped for them); sharing audio between readers
of the same book.
