# V2: narrate with the device's own voices — Plan

**Goal (V2, most important):** Press play and the book is read aloud immediately by the voices already on the reader's device (the browser's speech engine, `speechSynthesis`). No model download, no hours-long generation, no audio storage. Branch `feat/device-voice-engine` (several PRs, staged below).

## Decision (confirmed)

Device voices are **added alongside** Kokoro and become the default way to listen. Kokoro stays as the optional "Studio voice" for export and offline use, and is **retired later, based on usage** (stage 7). Kokoro is the proven path, so the generation plans are still built in full.

## Spike results (2026-10-07)

- **Mac, Chromium:** 180 voices, all `localService`, 41 English (Samantha etc.). A 568-character passage (about 36 s, past Chrome's ~15 s cutoff) played through on a local voice with no truncation. `boundary` fired for all 98 words. First audio in 20 ms. Pause and resume work on the Mac (owner-confirmed; my automated check had reported false, a flaw in the check).
- **iPhone (owner-tested):** voices run, **including in the background**. Quality is robotic, which is expected for instant TTS. Fine-tune voice choice and guidance later.
- **Android:** not yet tested.
- Implications: the "real-phone spike" in stage 6 reduces to Android plus lock-screen/Media Session behaviour; word-level highlight is viable on desktop and likely on iOS (confirm boundary events there); the picker should steer people to the best local voice available.
- Throwaway test page lived outside the repo; nothing to merge.

## What this removes for the common case

First play drops from "download 326MB, generate for hours" to instant. The run-controller, one-book-at-a-time, cloud/device storage choice, quota, and mobile background-generation problems (global-generation, PWA background spike) only apply to Studio mode.

## Facts

- Nothing uses `speechSynthesis` today. The player is built on pre-generated audio: two `<audio>` elements created by the player (`LocalAudio` is the context saying which chunks this browser holds, not the elements), a `Timeline` of generated chunks (`lib/player/timeline.ts`), `hooks/useAudiobookPlayer.ts` (510 lines before stage 1), a narration clock (`lib/player/clock.ts`, ms into the playing element), stored word timings for read-along highlight (`lib/player/highlight.ts`, `lib/read-along/*`), and Media Session wiring (`hooks/useMediaSession.ts`; `lib/player/media-session.ts` holds only its pure helpers).
- The timeline and manifest carry each chunk's `textLength` and `sentenceOffsets`, **not its text**. The player never sees the words; the reader page does. A device engine's source therefore needs the chunk text brought to the transport (stage 2).
- The saved position is `{ chunkIndex, offsetMs }` in `playback_positions` (`lib/player/position.ts`), written by `PlayerBar` four ways: a 5 s throttled PUT, a flush on pause, a beacon when the tab is hidden, and a beacon on unmount.
- The TTS seam on the generation side is `TtsProvider` in `lib/adapters/tts/types.ts`; it produces audio, which is the wrong shape for speech that cannot be captured.
- Text is already split into chunks (passages) per chapter, so each chunk can become one utterance.

## Which voices on phones (owner clarification)

The target is the phone's built-in **text-to-speech** voices (iOS Spoken Content / VoiceOver voices, Android TTS), not dictation, which is speech-to-text. Browsers ship no voices; `speechSynthesis` exposes the OS's. So Safari on iPhone and Chrome on Android reach those voices, and nothing else is needed to use them.

**Verify on a real iPhone and Android phone before relying on this (spike, stage 2):** (a) iOS likely does not expose Siri voices to web pages, only the standard and Enhanced ones; (b) some Android Google voices are network-backed (`localService === false`) and fail offline; (c) which voices appear in an installed PWA vs a browser tab. Record the findings here, and tune the picker's ordering and guidance to them.

## What `speechSynthesis` can and cannot do

- Can: list voices (`getVoices()`, loads asynchronously, wait for `voiceschanged`); speak an utterance with `voice`, `rate`; fire `boundary` events (word position) on most desktop browsers and Safari; `end`/`error` events.
- Cannot: give audio bytes (**no MP3 export, no cloud storage, no offline file**), known durations (scrubber and "N min left" must be estimated), reliable word boundaries everywhere (Android Chrome is weak), or lock-screen controls by itself.
- Known sharp edges, handle in the engine: Chrome stops long utterances (speak one chunk at a time, and keep chunks short, sentence level if needed); networked "Google" voices on Chrome are less reliable than local ones (prefer `localService` voices); `pause()/resume()` is unreliable on Android (implement pause as cancel + resume from the chunk start); voices differ per OS/browser, so a saved voice must be stored by name + language, not `voiceURI`.
- Mobile background: iOS and Android suspend speech when the page is backgrounded or the screen locks in most cases. **Spike this on real phones** before promising anything; a native wrapper (e.g. Capacitor with a native TTS plugin) is the only route to guaranteed background narration, and is out of scope here.

## Design

1. **Engine abstraction.** A `NarrationEngine` interface the player talks to (`lib/player/narration-engine.ts`, built in stage 1). Two implementations: `GeneratedAudioEngine` (`lib/player/generated-audio-engine.ts`, today's `<audio>` path, behaviour unchanged) and `DeviceVoiceEngine` (new). `useAudiobookPlayer` picks by the book's narration mode.

   As built, it differs from the first sketch (`load(chapters)`, `play(chunkIndex, charOffset)`, `seek(chunkIndex, charOffset)`) because the player drives it from React effects that re-run far more often than the position changes:
   - `load(source)` takes the engine's own source type (generated: the timeline and a src resolver; device: will need chunk text, see Facts), and is called again whenever it changes.
   - `seek(at)` is "be at `at`", called on every position change and on many renders where nothing moved. It must treat a position it is already at, or one it reported itself, as nothing to do. `seek(at, { exact: true })` is a deliberate move within the current chunk.
   - `play()` takes no position: it narrates from where the last `seek` put the engine, and returns `'started' | 'continuing' | 'waiting'` so the player logs a press, not a re-render. `pause()` returns whether it had been playing.
   - Positions are `{ chunkIndex, offset }` with `offset` in the engine's unit (ms for generated audio, characters for a device voice); stage 3 converts at this boundary.
   - Also `prepare(next)` (a preload hint an engine may ignore), `setRate`, `now()` (the live offset the narration clock reads), `open/close`, and `listen(events)`.
   - Events: `onProgress(at)`, `onEnded({ chunkIndex, next })` and `onError({ chunkIndex, next, error })`. **The engine moves itself on to `next`** at the end of a chunk (or past a chunk that failed to load), and the player then sets its position there. The player keeps what is the same for every engine: stepping over chunks with no audio on play and seek, pausing where nothing is ahead, marking the book finished, and the log.
   - `GeneratedAudioEngine` takes `intendedChunk`, a live read of the store's chunk. A seek reaches the store before it reaches the engine, and a `timeupdate` in between must be dropped; a device engine will need the same for a `boundary` event from a cancelled utterance.
2. **Position becomes text-based.** Device narration has no milliseconds, so the saved position is `{ chunkIndex, charOffset }`. Check `lib/player/position.ts` and the stored reading position first; generated mode keeps its ms position and converts at the boundary. Chapter jumps, "return to my place" and "listen from selection" map to a chunk and offset, which suits speech well.
3. **Scrubber and time.** Estimated duration from character count and the rate (words per minute baseline per voice, refined by measuring the first few chunks actually spoken). The scrubber moves by chunk/offset. Label estimates "about".
4. **Read-along highlight.** Drive the existing highlight from `boundary` events (word) when the voice emits them; otherwise highlight at chunk/sentence level. Feature-detect per voice at runtime (the first utterance either emits boundaries or doesn't), no user-agent sniffing. The narration clock for device mode returns the engine's progress rather than ms.
5. **Voices UI.** The voice picker lists device voices matching the book's language (**checked in stage 1: it is not stored.** `books` has no language column and ingest never reads `dc:language`; stage 5 needs a migration, run against both `DATABASE_URL` and `DATABASE_URL_TEST`, and an ingest change, and existing books have no language until re-ingested), local voices first, with a short note on getting better ones: macOS/iOS "Enhanced/Premium" and Windows "Natural" voices are downloaded in the OS's own settings. Audition = speak a sample sentence. Saved by name + language.
6. **Mode choice.** In the Audio Studio (see studio-guided-flow), step 0 becomes **Narration: "Listen now — device voice" (default) or "Studio voice — generate for export and offline"**. Studio mode keeps the four-step flow (voice → method → storage → generate). Device mode has just: pick voice, Play. Export is offered only in Studio mode, and the UI says why.
7. **Media Session / keep-alive.** `speechSynthesis` does not own the OS media session, so lock-screen and headset controls need a silent looping `<audio>` element holding the session (the same trick as the PWA spike, shared code). The handlers already call store actions (`play`, `pause`, `seekTo`, chapter jumps in `PlayerBar`), never an element, so they reach whichever engine the player holds with no change.
8. **Sleep timer, speed.** Speed maps to utterance `rate` (clamp to the voice's usable range; changing it applies from the next chunk, or re-speaks the current one). Sleep timer unchanged.

## Staged tasks

1. Extract `NarrationEngine` and wrap today's audio path as `GeneratedAudioEngine`, no behaviour change (full suite + `build:verify`, and a manual play in system Chrome). **Done on `refactor/narration-engine`**, except the manual play. Five behaviours the move touched were unpinned and got characterisation tests first: pausing the store pauses the element, a refused `play()` pauses the store, play is logged once per press not per passage, the narration clock follows the element after a boundary swap, and unmount silences both elements and drops the clock. The engine contract test is `lib/player/__tests__/narration-engine.contract.test.ts`.
2. `DeviceVoiceEngine` core: voice loading, one-chunk-at-a-time speaking, play/pause/seek, rate, error and "no voices available" handling.
3. Text-based position and estimated scrubber/duration.
4. Boundary-driven highlight with chunk-level fallback.
5. Voice picker, audition, language filtering, and the studio's mode choice.
6. Media Session and keep-alive. Real-phone spike for background behaviour; document the result here.
7. Later: retire Studio (Kokoro) mode based on measured usage. Not scheduled.

## Risks

- The player and timeline assume generated durations everywhere (scrubber, chapter readiness, "ready to play" counts, `chapter-readiness.ts`). Device mode makes every chunk "ready", so those paths must treat it as such rather than special-casing. Stage 1 is where this gets found; do not skip its characterization run.
- Voice quality varies a lot by device. Without a good voice installed, it may sound worse than Kokoro; the picker's guidance and a "Studio voice" fallback are the mitigation.
- Boundary support differs per voice and browser; the fallback must be the tested path, not the afterthought.

## Tests (few)

- Engine contract, run against both engines with a fake `speechSynthesis`: seeking mid-chunk resumes from the right offset, and the end of a chunk advances to the next. This is the decision the abstraction makes. Written in stage 1 as `narrationEngineContract(name, makeHarness)`; the device engine adds a harness (its `heard()` and `finishChunk()`), not a new test.
- Chrome long-utterance regression: the engine never hands the browser a chunk above the length cap (it splits instead).
- Highlight falls back to chunk level when no `boundary` event arrives.
- Voice saved by name + language resolves when `voiceURI` differs.

Run per stage: that module's tests + `npm run typecheck`; stages 1, 3 and 6 touch shared player code, so the full suite and `build:verify`.
