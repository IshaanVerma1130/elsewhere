# Building the public sample

`/try` and the landing hero serve one book with its audio already made, so
a stranger hears the product before being asked for anything. Nothing
about it touches an account, a database, or per-user storage — it is
`public/sample/`:

| File | What it is |
|---|---|
| `dracula.epub` | the source text: chapter I of *Dracula* (Project Gutenberg #345), trimmed to its first seven paragraphs |
| `sample.json` | chapters, chunk text, sentence offsets, blocks, the manifest, and the voice (`voiceId`) |
| `audio/<chunkIndex>.mp3` | one MP3 per chunk |
| `timings/<chunkId>.json` | that chunk's word timings, `{ "timings": [...] }` |

## Why Piper, not Kokoro

The sample is narrated in a free Piper voice, `en_US-joe-medium`
(Joe, male — `NEW_BOOK_PIPER_VOICE`), the voice a newly added book starts
in. Kokoro is not in the free product: it is planned as a paid, cloud-only
premium voice, so a sample in Kokoro would promise visitors something they
are not given. The first sample was Kokoro, exported from a browser; it is
gone.

Piper also reports when each word is spoken, so the sample carries word
timings and the reader underlines the current word exactly as it does for
a reader's own book, rather than only the sentence.

## Rebuild it

```bash
npx tsx scripts/build-piper-sample.mts ["<attribution line>"]
```

It runs entirely in Node, with no browser and no account. It downloads the
voice from huggingface.co once (~63 MB, cached in the OS temp directory as
`piper-samples-cache/`, shared with `make-piper-voice-samples.mts`), then
takes a few minutes for the 6 chunks.

Every step is the app's own, so the sample is what a reader would get:

1. The EPUB is cut with `prepareChapter` + `chunkText`, the ingest
   pipeline's own cut, so chunk ids (`c<chapter>-<index>`) and boundaries
   line up with the text the reader shows.
2. Each chunk's raw text goes through the rules normalizer
   (`normalizeRulesWithMap`) — what `prepareChunk` does for a reader with
   no Gemini key — and is synthesized by `PiperTtsProvider.synthesize`
   with the stock model, patched by `exposePiperDurations` as the worker
   patches it.
3. `encodeMp3` (64 kbps mono) writes `audio/<n>.mp3`; `mp3DurationMs`
   gives the manifest's `durationMs`.
4. `toStoredTimings` maps the word timings back onto the raw text and
   shifts them by the MP3 decoder delay — the browser runner's own step —
   and they are written to `timings/<chunkId>.json`. Each entry is marked
   `hasTimings: true`.
5. `sample.json` is rewritten. With no argument the existing attribution
   line is kept.

Old `audio/` and `timings/` files are deleted first, so a shorter book
leaves nothing stale behind. Commit the MP3s and JSON files with it.

`.mts`, not `.ts`. This package has no `"type": "module"`, so tsx
compiles a `.ts` file as CommonJS and the script's top-level `await`
fails to transform — the error names the await, not the extension.

## Rebuild it in Supertonic (not yet run)

The sample is moving to Freya (`supertonic-f2`). Supertonic runs on WebGPU,
so only a browser can make it. Two steps, and `public/sample` is untouched
until the last one:

```bash
npm run vendor:supertonic                                   # public/vendor/supertonic
npx tsx scripts/build-supertonic-sample.mts                 # public/bench/sample-plan.json
SUPERTONIC_ASSETS=/path/to/supertonic-3 node scripts/bench-browser/build.mjs
BENCH_OUT=/path/to/staging node scripts/bench-browser/serve.mjs 8764
```

Then open `http://localhost:8764/bench/sample.html` in the owner's Chrome and
wait for `DONE`. It writes `audio/<n>.mp3`, `timings/<chunkId>.json` and
`sample.json` under `BENCH_OUT`. Listen to it, then replace the shipped files:

```bash
rm -rf public/sample/audio public/sample/timings
cp -R /path/to/staging/audio /path/to/staging/timings /path/to/staging/sample.json public/sample/
```

Word timings in this bundle are estimated from the audio, not measured as
Piper's are (`supertonic-timings.ts`). The MP3s are 64 kbps mono as before, so
the total size is about the same, although Supertonic's pace will change the
durations. Do not run it before the pause handling (sentence and paragraph
gaps in `SupertonicTtsProvider`) is settled, because the audio depends on it.

## How the page plays it

`SampleReader` drives the real reader and `PlayerBar` with
`providerId="sample"` and `initialVoiceId="sample"`. Every `storageKey` is
`/sample/audio/<n>.mp3`, so the player fetches static files rather than the
authenticated route. Word timings are the same: `lib/player/timings-client.ts`
reads `/sample/timings/<chunkId>.json` when the voice is `sample`, because
`/api/chunks/:id/timings` answers a signed-out visitor 401. Real books are
untouched.

The hero caption names the voice from `sample.json`'s `voiceId` through
`findCatalogueVoice`, which looks in both the Piper and Supertonic catalogues.

**Check it.** Open `/try` signed out. Press play. The underline should
follow the narration word by word, as it does for a real book.

## The text

Two Andersen tales — *The Real Princess* and *The Emperor's New Clothes* —
1,986 words over 2 chapters. Two rather than one so the sample shows
chapter navigation. They are lifted out of Project Gutenberg #25545,
*Children's Literature* (public domain in the USA), because the anthology
itself is 54,594 words — six hours of narration, far too much to ship:

```bash
python3 scripts/extract-story.py two-fairy-tales.epub 192,193
```

A different book works the same way: replace `two-fairy-tales.epub` and
rerun. Keep it short — every MP3 is committed to this repo.

## Attribution

Pass a line naming the text, its source and the voice; it is printed above
the reader. Project Gutenberg texts are public domain in the US but carry
their own trademark terms — strip the Gutenberg boilerplate header and
footer from the EPUB before shipping it, and credit the author and the
source plainly.

Joe's training data is CC0, so the sample needs no credit. Every voice in
`PIPER_VOICES` is one whose training chain allows commercial use; a voice
that does not is moved to `RETIRED_PIPER_VOICES` instead of being deleted,
so audio already made in it still plays. A sample is public and commercial
by nature, so it is never narrated in a retired voice.

`scripts/build-sample.mts` is the old assembler for audio exported from a
browser. It is kept for that case but is not how the sample is made.
