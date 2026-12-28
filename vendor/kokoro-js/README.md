# Vendored kokoro-js

Source: <https://github.com/hexgrad/kokoro/tree/main/kokoro.js/src>
Version: 1.2.1 (the `version` in that directory's `package.json`)
License: Apache-2.0, see `LICENSE` (copied from the published package).

`scripts/vendor-kokoro.mjs` bundles `src/kokoro.js` with esbuild into
`public/vendor/kokoro/kokoro.web.js`, which the speech worker imports.

## Why it is vendored

The published `dist/kokoro.web.js` builds its result with `RawAudio`, which
keeps only the waveform. The timestamped model also returns a `durations`
output (one length per phoneme token), and that is what read-along timing is
built from. The bundle is minified, so the only way to read that output is to
build from source.

## Local changes

- `generate()` returns `{ audio, samplingRate, durations, phonemes }` instead of
  a `RawAudio`. Read-along needs the durations and the phoneme string they line
  up with; nothing else in the app consumes the old shape.
- The model call moved into `_infer()`, which returns the waveform and
  `durations` (null on the plain export). `generate_from_ids()` calls it and
  still returns a `RawAudio`, so `stream()` is unchanged.
- `hf.backends.onnx.wasm.wasmPaths` is set from `import.meta.url` at import
  time. transformers.web.js otherwise points it at cdn.jsdelivr.net; the ONNX
  runtime files are served beside the bundle, so this keeps it off the CDN and
  working offline.

`phonemize.js`, `splitter.js` and `voices.js` are unmodified.

`KOKORO_PUNCTUATION` in `lib/adapters/tts/kokoro-timings.ts` mirrors
`PUNCTUATION` in `src/phonemize.js`; update the two together on any upstream
bump.
