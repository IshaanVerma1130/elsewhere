# Making the voice audition clips

> **Status, 17 November 2026.** Only Piper voices are offered, so the
> Kokoro clips below are parked with the Kokoro voices (the code and the
> 28 files are kept for the future cloud-only premium voice). The Piper
> clips, which readers and the home page play, are made by their own
> script; see "Piper" further down this page.

Beside the voice selector there is a button that plays a few seconds of
the chosen narrator, so a reader can hear a voice before committing a
whole book to it. It plays a static file, `public/voices/<provider>/<voiceId>.mp3`,
and renders nothing at all when that file is missing.

The clips are generated, not recorded, and they can be remade
identically at any time with one command. Nothing here needs an account,
a browser or an API key.

## What you need

1. **The installed dependencies.** `npm install`, nothing more. The
   script uses kokoro-js's Node build, which runs the model on
   onnxruntime-node's CPU backend, and the app's own MP3 encoder.
2. **Network access to huggingface.co, once.** The first run downloads
   the Kokoro model (`onnx/model_q4.onnx`, 305 MB, plus its tokenizer and
   config) into `node_modules/@huggingface/transformers/.cache/`. Later
   runs use that copy. The voice files ship inside the `kokoro-js`
   package.

## Steps

**1. Run it.**

```bash
npx tsx scripts/make-voice-samples.mts
```

`.mts`, not `.ts`, for the reason given in `docs/sample-book.md`: this
package has no `"type": "module"`, and the script uses top-level `await`.

After the model is cached it takes about half a minute on an Apple
Silicon Mac. It prints one line per voice with its size and duration,
then the total.

**2. Check it.** Every line should show roughly 25–45 KB and 3–6 s. On a
book page with Kokoro selected, the button appears beside the voice
selector, and pressing it plays the clip.

**3. Commit the 28 files** in `public/voices/kokoro/`.

## What is in each clip

**The sentence**, verbatim from *The Real Princess* in the sample book
(`public/sample/sample.json`, chunk 1):

> But he was very sad, because he wanted to marry a real Princess.

It is prose, not a pangram, because a narrator is chosen for how they
carry a comma and a clause. Covering every phoneme does not show that.
To change it, edit `SENTENCE` in the script and this page together.

**The voices** are the 28 in `lib/adapters/tts/kokoro-voices.ts`, read
from that file, so a voice added there gets a clip on the next run.

**The model** is the one readers get, taken from the app's code rather
than restated in the script:

| | Value | From |
|---|---|---|
| Model | `onnx-community/Kokoro-82M-v1.0-ONNX` | `KOKORO_MODEL_ID`, `lib/adapters/tts/kokoro-backend.ts` |
| dtype | `q4` | `KOKORO_BACKEND`, what every reader gets |
| Text handling | trim silence, float to 16-bit PCM | `KokoroTtsProvider.synthesize`, the method the browser runner calls |
| Encoding | 64 kbps mono MP3, 24 kHz | `encodeMp3`, `lib/audio/mp3.ts` |

Only the runtime differs: readers run the model on onnxruntime-web's WASM
build, the script on onnxruntime-node's CPU backend. The weights and
precision are the same, so the two can differ only by floating-point
rounding. The
voice files in `kokoro-js` are byte-for-byte identical to the ones the
browser build fetches from Hugging Face; all 28 were compared when these
clips were first made.

## Where the output goes

`public/voices/kokoro/<voiceId>.mp3`, for example
`public/voices/kokoro/af_heart.mp3`. Expect 25–45 KB per clip and about
800 KB for all 28. The first run produced 795 KB in total, with clips
from 3.2 s to 5.4 s long.

## Piper

The Piper clips come from their own script, and read a different passage from the Kokoro ones (the Piper voices are the ones a reader and the home page actually play):

> The Count’s eyes gleamed, and he said: “Listen to them--the children of the night. What music they make!”

It is verbatim from Bram Stoker's *Dracula*, chapter 2 (Project Gutenberg #345, public domain), about 6 s spoken, and opens on words rather than a date or number. To change it, edit `SENTENCE` in the script and this page together.

```bash
npx tsx scripts/make-piper-voice-samples.mts
```

It needs only `npm install` and network access to huggingface.co. The
first run downloads all 11 stock models, about 0.7 GB, into the OS temp
directory (`piper-samples-cache`), and later runs reuse them. Each model
is patched by `exposePiperDurations` and spoken through
`PiperTtsProvider.synthesize` and `encodeMp3`, the same path a run in the
browser takes; only the runtime is onnxruntime-web's Node build instead of
its browser one.

The clips land in `public/voices/piper/<voiceId>.mp3`. Commit all 11, and delete the clip of a voice that is retired.

## Gemini

There are no Gemini clips, and that is deliberate. Making them would
mean calling the paid Gemini API, and this project does not spend money
on APIs. With no file under `public/voices/gemini/`, the audition button
does not render for Gemini voices.

## Supertonic

The ten Supertonic voices have clips in `public/voices/supertonic/`, made
in a browser because they run on WebGPU: `scripts/bench-browser/samples.ts`
speaks the same Dracula sentence through the app's own
`SupertonicTtsProvider` and MP3 encoder. Build the page and its server with
`scripts/bench-browser/build.mjs` and `serve.mjs` (both explain their
inputs), open `/bench/samples.html` in Chrome, and `BENCH_OUT` receives
the files. The model (400 MB) downloads on first run.
