# Local voices: Kokoro on the processor, Piper beside it — Design

Date: 2026-10-13. Approved in conversation; this records it.

## Why

- **WebGPU Kokoro is unusable on a MacBook.** fp32 on WebGPU takes all the
  unified memory it can get, with no way to cap it, and blocks the GPU work
  that draws the desktop, so the whole machine stutters while a book
  generates. fp16 was tried earlier and produced gibberish.
- **The processor path was too slow to be the only path.** Kokoro q8 on
  WASM runs at about 1.15× real time, so a reader catches up with the
  generator.
- **Piper is fast on the processor.** The spike on `feat/piper-tts-spike`
  (`docs/superpowers/spikes/piper/README.md`) measured 7–18× real time, and
  the owner judged the quality acceptable.

## Measurements behind the choices (2026-10-13)

Kokoro, af_heart, the spike's 37 s Pride and Prejudice passage. Headless
Chrome on an M3 with 8 cores, WASM only, cross-origin isolated, ONNX
Runtime's default thread count.

| Model | Download | Speed | Peak Chrome RSS | Durations |
|---|---|---|---|---|
| `Kokoro-82M-v1.0-ONNX-timestamped` q8 | 92 MB | 1.15× | 2.0 GB | yes |
| `Kokoro-82M-v1.0-ONNX-timestamped` q4 | 305 MB | 2.15× | 2.8 GB | yes |
| `Kokoro-82M-v1.0-ONNX` q8 | 92 MB | 1.16× | 1.9 GB | no |
| `Kokoro-82M-v1.0-ONNX` q4 | 305 MB | 2.06× | 2.4 GB | no |

The plain export is the same size and speed as the timestamped one but has
no durations, so read-along would be lost. The owner listened to q4 and q8:
q8 flows a little more naturally, q4 is acceptable, and **speed wins**,
because a reader should not have to stop and wait for generation.

Piper durations without hosting patched models: an in-browser protobuf edit
exposes the `/Ceil` node's output as a second graph output. It took 4–12 ms
per model on all 8 voices tried, and `sum(durations) × 256` equalled the
waveform length on every one.

## Decisions

1. **Kokoro runs on WASM only, with q4 timestamped.** WebGPU support is
   removed, not hidden.
2. **The voice decides the engine.** Kokoro and Piper coexist, and the
   voice a book uses decides which one generates it. There is no
   per-deployment or per-user engine setting.
3. **All 38 English Piper voices are offered.** Licensing is the owner's
   to clear; the catalogue records each voice's dataset licence.
4. **Phones can generate with Piper voices.** Kokoro stays blocked on a
   handheld.
5. **The picker is grouped by engine.**

## Design

### 1. Kokoro: WASM only, q4

- `lib/adapters/tts/kokoro-backend.ts` keeps a single backend,
  `{ device: 'wasm', dtype: 'q4' }`. Removed: `WEBGPU_BACKEND`,
  `probeKokoroBackend`/`selectKokoroBackend`'s GPU branch, the device
  preference (`devicePreference`, `setDevicePreference`, `preferProcessor`,
  `prefersProcessor`), and `chooseBackend`.
- `lib/adapters/tts/kokoro.ts`: the WebGPU-to-WASM fallback on load and
  `allowProcessor` go.
- `lib/adapters/tts/kokoro-worker-loader.ts`: the WebGPU recycling after N
  generations goes. It existed for ONNX Runtime's GPU buffer pool leak.
- `KOKORO_MODEL_SIZE_LABEL` becomes one label: `305MB`. `lib/model-cache.ts`
  maps q4 to `/onnx/model_q4.onnx`.
- The Studio's method step is skipped, using the existing `methodSkipped`
  path (`onChooseDevice` is never passed). `recommend()` loses `method`.
  The crash notice loses its "generate on the processor" switch, because
  there is nothing to switch to.
- Threads: ONNX Runtime's default, `min(4, ceil(cores / 2))` when the page
  is cross-origin isolated, which it is. Using every core would turn GPU lag
  into CPU contention.
- The landing page and marketing copy that mention a graphics card are
  updated where they would now be false.

### 2. Engine from the voice

- New file `lib/adapters/tts/engines.ts`, plain data and server-safe:
  `type LocalEngine = 'kokoro' | 'piper'` and
  `engineForVoice(voiceId): LocalEngine`. A voice is Piper's when it is in
  the Piper catalogue; anything else is Kokoro's. The id shapes cannot
  collide: `en_US-ljspeech-medium` against `af_heart`.
- `ttsProviderId(env, voiceId?)`: when the deployment kind is `kokoro`,
  which now means "voices that run in the browser", it returns
  `engineForVoice(voiceId)`. With no voice it returns `kokoro`. Gemini and
  mock deployments are unchanged. `TTS_PROVIDER=kokoro` keeps its name, so
  no production environment variable changes.
- Every server caller already has the voice id and passes it: progress,
  manifest, reservation, audio, voice, rendition (twice), timings and
  prepare. `saveBookVoice` stores the derived id.
- Existing renditions are keyed `kokoro` and stay correct. Nothing is
  migrated.
- Client: `providerId === 'kokoro'` checks keep meaning "browser
  deployment". Anything that keys audio by provider, such as the local
  store overlay and the book page's progress query, uses
  `engineForVoice(voiceId)`. `browser-runner.ts` already uses
  `provider.id`.
- `run-controller.ts` builds `KokoroTtsProvider` or `PiperTtsProvider` by
  `engineForVoice(request.voiceId)`. `RunRequest.kokoro` becomes
  `RunRequest.local` engine options.

### 3. Piper

- The spike's code comes over from `feat/piper-tts-spike`:
  `lib/adapters/tts/piper*.ts`, `scripts/vendor-piper.mjs`,
  `types/onnxruntime-web.d.ts` and `lib/adapters/tts/__tests__/piper.test.ts`.
  The spike's docs, samples and scripts stay on the spike branch.
- `vendor:piper` runs beside `vendor:kokoro` in `predev`, `prebuild`,
  `prebuild:verify` and `pretest`. It shares Kokoro's ONNX Runtime `.wasm`
  rather than copying a second 11 MB file.
- **Catalogue** (`piper-voices.ts`): the 38 English voices in
  `rhasspy/piper-voices` `voices.json`, as static data: id, display name,
  accent (American or British), quality (x_low to high), download size,
  speaker count and dataset licence. Multi-speaker voices speak as speaker 0.
- **Models** are fetched from Hugging Face (`PIPER_HF_BASE`). The spike
  verified CORS against the app's COEP. Each model is kept in a Cache API
  bucket, `piper-voices`, so a voice downloads once, and the bucket also
  answers "is this voice cached" for the download notice.
- **Durations:** the worker runs `exposePiperDurations(bytes)`
  (`lib/adapters/tts/piper-onnx-patch.ts`) before creating the session. The
  engine reads the duration output by the name the patch reports, not a
  hard-coded `w_ceil`. If the patch finds no `/Ceil` node, the voice still
  speaks and timings are undefined, which is what Kokoro does when its
  durations do not add up.
- `floatToPcm16` moves out of `kokoro.ts` into a shared module.

### 4. Interface

- **Voice picker:** two groups. "Kokoro: most natural, about 2× real time
  on a computer" and "Piper: fast, works on phones". Each voice shows its
  accent and quality, and Piper voices also show their download size.
- **Handheld:** the Kokoro group is shown but disabled, with one line
  saying why. Generate is offered for a Piper voice. `HANDHELD_NEEDS_GPU`
  is replaced by copy that names Piper as the way to generate on a phone,
  and `recommend()` no longer returns null on a handheld.
- **Download notice:** the size comes from the chosen voice (305 MB for
  Kokoro, the catalogue size for Piper), and is left out when that voice is
  already cached.
- **Funnel events** `funnel.model_download_started` and `completed` carry
  `engine` and `voiceId`.

### 5. Errors

- A Piper model that fails to download or load ends the run through the
  same path as a Kokoro load failure (`endingMessage`), with copy naming
  the voice.
- A failed duration patch costs read-along, never the audio.

### 6. Tests

These follow the repo's few-tests rule:

- **Routing:** one route test that uploads a rendition with a Piper voice
  and reads progress back, which lands under `piper`, and a Kokoro voice,
  which lands under `kokoro`. Mutation check: hard-code `kokoro`, and the
  test must fail.
- **The patch:** a hand-built tiny ONNX model, input → `Ceil` node named
  `/Ceil` → a second node → output, patched and then run through
  onnxruntime-web in Node. It asserts the exposed output holds the ceil of
  the input. Mutation check: break the graph length rewrite, and the test
  must fail.
- `piper.test.ts` from the spike: timings on the chunk's clock.
- The Kokoro backend and recommend tests that pin WebGPU behaviour are
  deleted along with that behaviour.

### 7. Delivery

- **PR A**, `feat/kokoro-processor-only`: section 1.
- **PR B**, `feat/piper-voices`: sections 2 to 5.

Each PR is verified in the owner's Chrome on localhost:3000 before it
opens: generate a chapter, play it, read-along highlights. For PR B also
check one Piper voice on the phone layout. CI runs the full suite and
`build:verify`.

## Out of scope

- Non-English Piper voices. They need eSpeak data for other languages,
  which the `phonemizer` package does not ship.
- A credits or attribution page for CC BY voices.
- Choosing a speaker on multi-speaker voices.
- The device-voices plan (`2026-10-07-v2-on-device-voices.md`) is
  separate and unaffected.
