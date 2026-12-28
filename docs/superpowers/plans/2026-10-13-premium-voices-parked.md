# Premium voices (Kokoro on a server) — parked

Status: **parked** (2026-10-13). To be built together with the paywall.
Nothing here is scheduled.

## Why it is parked

Kokoro sounds better than Piper, but in the browser it is too slow to
offer. On WASM q4 it measured 1.6–2.0× real time on an M3, so a reader
waits about 40 seconds for the first audio of a chapter. In the same
measurement, Piper's low and medium voices ran at 17–29×. The owner
judged that nobody would wait that long, so Kokoro was taken out of the
interface (#211). Its code stays.

## The idea

Offer Kokoro as **Premium voices**, generated on the server on a GPU,
behind the paywall. Readers hear each voice before they pay, through the
existing preview clips in `public/voices/kokoro/` (one sentence each, q4).
Those clips do not need to be generated again.

## Decisions already made

- **Where it runs:** serverless GPU (for example Modal or RunPod) running
  Kokoro, not the VPS. The VPS CPU would take hours per book and slow the
  site.
- **Fallback:** a hosted Kokoro API if serverless proves awkward. In
  October 2026, DeepInfra and Together via OpenRouter quoted $0.62–0.99 per
  million characters, roughly $0.30–0.50 for a 90,000-word novel.
- **Who:** nobody until the paywall exists. There is no Premium option in
  the interface today.
- **Name in copy:** "Premium voices", not "Kokoro".
- **Voices to offer:** the 25 the owner kept by ear. All 28 except af_nicole,
  af_river and am_echo, which were dropped.

## What already exists to build on

- **The provider and its routing.** `KokoroTtsProvider` (`lib/adapters/tts/kokoro.ts`),
  its segmenting, timing alignment and word timings are intact.
  `engineForVoice` still maps Kokoro ids to `kokoro`, and renditions made
  in Kokoro are still keyed `kokoro` and still play.
- **The server path.** `synthesizeBook` (`lib/synthesis/runner.ts`), the
  synthesize route, cloud storage and reservations already serve
  server-side providers (Gemini uses them). A Premium provider would be a
  server `TtsProvider` calling the GPU endpoint.
- **What a run must produce.** Word timings for read-along come from
  Kokoro's `durations` output in the timestamped model. A server
  implementation must return them in the same `ChunkWordTiming` shape.
- **The generation block.** `localGenerateBlock` currently refuses Kokoro
  in the browser on every device. Premium would route Kokoro voices to the
  server instead of refusing them.

## Compatibility

Audio already made in a Kokoro voice must keep playing through any of
this. The rendition key `(chunkId, 'kokoro', voiceId)` is the contract.
