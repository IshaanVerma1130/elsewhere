# Studio: delete audio only, one Export section, notes as PDF — Plan

Branch `feat/studio-audio-and-export`. Build after `studio-guided-flow` (both rework `AudioStudioDrawer.tsx`; these sections sit below its numbered steps).

## Facts (read from the code)

- **Deleting only the audio already exists**, but is hard to find and narrow: `ClearVoiceAudio` in `AudioStudioDrawer.tsx` removes the *current voice's* audio *from this browser*, behind the collapsed "Delete book or audio" danger zone, with the two-press confirm (real passage count, voice name, disabled while a run is live). It does not remove other voices' audio or the cloud copy.
- Export today is one MP3 button: `ExportControls` → `ExportButton` (phases `idle → collecting → confirm → failed`; assembles an MP3 with chapter markers in the browser), rendered through the drawer's `exportNode` slot. Filename comes from `exportFilename(meta)`.
- Notes: `NotesButton.tsx` builds `rows` with `marksIndex()` (`lib/reader/marks-index.ts`). A `MarkRow` is `{ id, chunkIndex, start, chapterTitle, text, note, colour, style }`, in reading order. "Download notes" calls `notesMarkdown()` and saves `…-notes.md`.
- Highlight colours are CSS vars in `app/globals.css`: `--mark-yellow #f7e6a8`, `green #cfe6c4`, `blue #c9dcf0`, `pink #f2ccd6`, `purple #ddd0ec`, each with a dark-theme variant. No PDF library is installed.

## 1. Delete only the audio (studio)

- New unfolded **"Manage audio"** section after Export (not inside the danger zone; the danger zone becomes "Delete book" only). It appears only when there is audio to remove.
- Two actions, same two-press confirm as today, each stating exactly what goes and how much space it frees (`formatBytes`):
  - **Delete this voice's audio** — the existing `ClearVoiceAudio`, moved.
  - **Delete all audio for this book** — every voice. If the book's home is the cloud, this also removes the cloud copy and frees the quota.
- The book, its text, notes, highlights and reading position stay. The studio goes back to the "no audio yet" state so the reader can generate again, possibly with another voice or storage choice.
- Cloud deletion needs a server path: `DELETE /api/books/[id]/audio` (**check** what `app/api/books/[id]/audio` already serves). Scoped by `userId`, another user's book answers 404 (never 403), deletes renditions and storage objects, releases the reservation and quota.
- **Risks to settle before building:** purge this book's entries from the browser upload outbox, or deleted audio re-uploads; check that `presence`/home reset to a state where "Store in" is offered again; refuse while a run, move or transfer is live (same rule as today).
- Hidden in V2 device-voice mode (no audio exists).

## 2. One Export section, three options

One section, three choices (radio-style cards with a single **Export** button, or three buttons; pick whichever matches existing patterns):

1. **MP3 audiobook**
2. **Notes (PDF)**
3. **Both**

- Availability, stated in the UI, not silently disabled: MP3 needs generated audio ("Generate audio first"); Notes needs at least one highlight or note ("No notes yet"); Both needs both. In V2 device-voice mode only Notes is available.
- **Both** downloads two separate files, notes first (instant, still inside the click) and the MP3 after its normal collect/confirm flow. Browsers may ask once to allow multiple downloads; if that proves to block the second file in practice, fall back to a single ZIP (stored, not compressed).
- Refactor, not rewrite: pull the MP3 phases out of `ExportButton` into a `useMp3Export()` hook so the section and the existing confirm/progress UI share one implementation. Filenames: `exportFilename(meta)` for the MP3, and `…-notes.pdf` from the same slug.
- Marks come from one source: lift the `rows` computation out of `NotesButton` into a `useNotesRows()` hook that both it and the Export section use, so the two can never disagree on what "notes" means.

## 3. Notes as a PDF

Each entry, in reading order, is exactly the owner's format:

```
Chapter: 23. MOVING AVERAGE CONVERGENCE-DIVERGENCE: MACD LINES AND MACD HISTOGRAM
Highlight: "Crossovers of the MACD … bulls dominate the market"   <- text on the mark's own colour
Note: see later
```

- **Chapter** is the running-head text from the coloured band (**verify** `RunningChapter` and `chapterAt(starts)` give the same string, number prefix included; use the one the band shows).
- **Highlight** is the full selected text (never abbreviated; the "…" above is only the example's shorthand), painted on the mark's colour. Underline-style marks (`row.style`) render as an underline in that colour under a label that matches (**check** the style values). The **Note** line is omitted when there is no note.
- Colours always use the **light-theme** `--mark-*` values, whatever theme the reader is on (white paper). A narrow colour bar at the entry's left edge repeats the colour so it survives black-and-white printing.
- Header: book title, author, export date, and the count. Entries keep together across page breaks where possible. Long passages split cleanly.
- **Library choice:** `@react-pdf/renderer`, loaded with a dynamic `import()` only when the button is pressed so it never touches the main bundle. It supports embedded fonts and flowing text. Embed the reading face (Literata) as TTF/WOFF in `public/fonts` (it does not accept WOFF2, which is what `next/font` serves). Fallback if it fights Next 15/React 19: `pdf-lib`. Do a half-day spike first: bundle isolation, font embedding, and a book with 500 notes.
- The Notes sheet's **Download notes** button calls the same function and saves the PDF by default. **Markdown stays as a second format** (confirmed): the button offers PDF and Markdown, and the Export section's Notes option uses the same choice.

## Tasks

1. `useNotesRows()` hook; `NotesButton` uses it.
2. PDF spike, then `lib/export/notes-pdf.ts` (pure data → document) and the dynamic loader.
3. Wire **Download notes** to the PDF.
4. `useMp3Export()` extraction (no behaviour change).
5. The three-option `ExportSection`, replacing the `exportNode` slot content; **Both**.
6. "Manage audio" section, server delete route, outbox purge.

## Confirmed decisions

- Markdown notes export is **kept** beside the PDF; `notesMarkdown` and its test stay.
- "Delete all audio" includes the cloud copy, and the confirmation says which copies go.
- **Both** downloads two files (notes first), not a ZIP.
- `@react-pdf/renderer`, lazy-loaded; `pdf-lib` is the fallback if the spike fails.
- One entry block per highlight with its own Chapter line, as in the owner's example.
- Still to verify in the code: the Chapter line matches the running-head band text, number prefix included.

## Tests (few)

- `notes-pdf` data builder: rows → entries have chapter, full text, colour, and omit the note line when empty (the format is the contract).
- Export availability: nothing generated → MP3/Both unavailable; no notes → Notes/Both unavailable.
- Delete route: another user's book answers 404, audio gone, quota released. Outbox purge: a deleted book's queued uploads don't resend (the regression this risks).

`build:verify` required (new route, new dependency, bundle change). Verify the PDF by opening a real export in Preview and in a phone viewer.

## Built — where the plan changed

Checked against the code before building; these Facts and decisions did not hold, or needed settling.

- **The delete route already existed.** `DELETE /api/books/[id]/audio` (Task 16D) served Settings: cloud books only, every voice, refused while any reservation is live, `audio_home` back to null. It is extended rather than added: `?voice=` deletes one voice (book home reset only when nothing is left), `?home=device` with `x-device-id` deletes a device book from its own browser. Bare, it is still Settings' cloud-only call, so Settings' I1 guard (a stale list must not delete a book that moved to a device) holds.
- **`ClearVoiceAudio` cleared this browser only** and left the server rows, so the book read "N passages were cleared from this browser" rather than ungenerated. Both Manage audio actions now delete everywhere: rows, cloud files (quota), this browser's copies and their queued uploads. "This voice" is offered only when more than one voice has audio; with one voice the two actions would delete the same thing.
- **No V2 device-voice mode exists** (`2026-10-07-v2-on-device-voices.md` is unbuilt), so there is nothing to hide for it yet.
- **Chapter line** — verified: `RunningChapter` and `marksIndex` both read `ChapterStart.title`, which the page fills from the chapter's own title, so the PDF prints exactly what the band shows (number prefix only where the book's title has one).
- **Mark styles** are `highlight | underline | both`. `underline` prints as "Underline:" with the line colour under the words; `both` prints as "Highlight:" with the wash and the underline.
- **Library: pdf-lib, not @react-pdf/renderer.** The spike installed react-pdf 4.9 and rendered the owner's format, but its pagination is super-linear (500 notes: 14 s; 32 s with page numbers), and its page-number `render` pass threw ("unsupported number") whenever a text inherited a line height. pdf-lib with a one-pass layout renders 500 notes in ~0.75 s in Node after caching word widths and glyph encodings (fontkit reshapes every string otherwise; uncached it took 7 s). The renderer, pdf-lib and fontkit are lazy chunks (≈4 KB, 422 KB, 733 KB) loaded only on the press; none is in the book page's entry files or the shared chunks (checked against `app-build-manifest.json` and the shared chunks after `build:verify`). Literata 400/600 and Archivo 600 are embedded from `public/fonts` as TTF, subset, with their OFL files.
- **Notes are not instant.** "Both" still saves the notes first, then runs the MP3's collect/confirm flow; if the notes fail, the MP3 is not started.
- **The PDF/Markdown choice** is one control in both places, remembered per browser, so the Notes sheet and Export agree.

### Delete: what goes, what is refused

Goes: the rendition rows (all voices, or one), their cloud files (after commit, through `deleteUnreferenced`), the quota they held, this browser's copies and outbox entries; with nothing left, `audio_home`/device id/label go to null and "Store in" is offered again. The book, text, marks and position stay.

Refused, because a writer would otherwise put audio back or lose its only copy:
- a run or transfer live in this tab; another tab's run heartbeat or move marker (IndexedDB);
- any reservation on the server, whoever holds it (a run or a move-to-cloud on another device) — except one this browser holds with nothing running here, a dead run's leftover that would block the delete for its 7-day TTL; that one is released through the existing cancel route first;
- a device book from a browser that is not its home (its only copy is unreachable from here); a book whose home changed since the page read it.

Another device's leftovers: a browser that opens a book whose home is null clears whatever it still holds for it, outbox included, so its queue cannot re-upload deleted audio under a later reservation. A download (move to device) in flight on another device has no reservation; the delete goes ahead and that move then fails at its flip (`not-cloud`), leaving leftovers that the same rule clears.
