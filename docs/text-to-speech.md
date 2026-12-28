# Text to speech

Narration is generated in the reader's browser. The text of a passage goes from
your server to the reader's own device and is not sent to a speech provider.

## The engines

| Engine | Runs on | Voices | Download | Word timings |
|---|---|---|---|---|
| **Piper** | Processor (WASM) | 65 in 24 languages | 21 to 128 MB per voice, usually about 63 | Measured, from the model |
| **Supertonic 3** | Graphics card (WebGPU) | 10, English | 400 MB, shared by all ten | Estimated, from pauses and syllables |
| **Kokoro** | Parked | Existing audio still plays | None | Measured |
| **Gemini** | Server | Optional | None | None |

Models come from Hugging Face the first time a voice is used and stay in the
browser's cache.

**Piper** is the default and works on phones, in Safari, and on one core. In one
run, a 27,000-word book (2 h 9 min of audio) took 13 minutes on a computer,
about ten times faster than listening to it.

**Supertonic** needs WebGPU. It is not offered on phones, on iPads, or in
browsers without WebGPU.

**Kokoro** sounded better but made a reader wait about 40 seconds for the first
audio. It is hidden, and its code stays so that books already made with it keep
playing.

**Gemini** is the one provider that runs on the server and sends text to a third
party. Server-side synthesis is not wired through the current storage model, so
it refuses to generate new audio. Use `TTS_PROVIDER=kokoro`: the name is
historical and means "in the browser", for Piper and Supertonic alike.

## From passage to audio

```mermaid
flowchart LR
  A["Raw passage"] --> B["Narration rules<br/>(server)"]
  B --> C["Sentences"]
  C --> D["Phonemes<br/>eSpeak NG"]
  D --> E["Model<br/>ONNX Runtime"]
  E --> F["Join with pauses"]
  F --> G["MP3, 64 kbps"]
  E --> H["Word timings"]
  B -->|edit map| H
```

### 1. Say it the way a person would

`lib/adapters/normalizer/rules.ts` rewrites text for the ear:

| Written | Spoken |
|---|---|
| `Dr. Watson` | Doctor Watson |
| `Henry VIII` | Henry the Eighth |
| `$4m` | four million dollars |
| `14,327 ft` | fourteen thousand three hundred twenty-seven feet |
| `1939–1945` | nineteen thirty-nine to nineteen forty-five |
| `he read the letter` | he *red* the letter |
| `example.com/a/b?c=d` | example dot com |

The order matters. Web addresses go first, because later rules would read their
dots as full stops. Money goes before units, or `$4m` becomes four metres.

These rules write English words, so they apply only when the voice speaks
English. Other voices get only the punctuation rules that create pauses.

**Domains.** Some shorthand is only safe in context: "TR" means true range in a
trading book and nothing elsewhere. A domain profile
(`lib/text/narration/domains`) holds such rules back until a passage shows at
least two signs of being about that subject. Trading is the only profile so far.

**Formulas.** MathML is spoken from its structure (`lib/epub/math-speech.ts`), so
a fraction is read as a fraction. This happens at upload.

### 2. Remember every edit

If "$5K" is spoken as four words, the highlight still has to land on "$5K". All
rewriting goes through `MappedText`, which tracks which original characters each
new one came from. The browser gets that map with the text and uses it to carry
word timings back to what is on the page.

### 3. Synthesise, sentence by sentence

A provider implements one small interface (`lib/adapters/tts/types.ts`): text and
a voice in, raw PCM and optional word timings out.

Piper takes at most 400 characters at once and Supertonic 300, so long sentences
are split at a comma, semicolon or colon where possible. Models leave little or
inconsistent silence of their own, so the pauses are ours:

| Pause | Piper | Supertonic (added) |
|---|---|---|
| After a sentence | 250 ms | 250 ms |
| Paragraph break inside a passage | 600 ms | 600 ms |
| Before a heading | 500 ms | 400 ms |
| Inside a split sentence | 120 ms | 120 ms |

Models run in a Web Worker so the page stays responsive. The Supertonic worker is
replaced every 40 passages, as insurance against graphics memory that the runtime
never gives back.

### 4. Encode

PCM becomes MP3 at 64 kbps in another worker. The stored duration is measured
from the MP3's own frames, not from the PCM. The encoder adds about 60 ms per
passage, which over a 448-passage book would put the timeline 27 seconds out.

## Read-along

While a passage plays, the current sentence is lit and the current word
underlined.

- **Piper** works out how long each phoneme lasts but does not report it.
  `piper-onnx-patch.ts` exposes that number by appending one field to the model
  file in memory, in a few milliseconds. Phonemes are then matched to words
  (`piper-align.ts`). If a model has an unexpected shape it is left alone: it
  still speaks, without timings.
- **Supertonic** reports only one length per sentence. Words are placed by
  matching commas and dashes to real silences in the audio, then sharing the time
  between them by syllable count.
- **Without timings**, the position is estimated from the passage's length.

Highlights are drawn with the CSS Custom Highlight API, so the book's own markup
is never changed and nothing on the page moves.

## Playback and export

One `<audio>` element is handed each passage in turn. Two elements with a
handover would leave less of a gap, but iOS left the second one silent.
`preservesPitch` keeps the voice natural from 0.5× to 3×.

**Download M4B** joins a book's MP3 frames into one audiobook file with chapters,
in the browser, without re-encoding them (`lib/audio/m4b.ts`).

## Adding a voice or an engine

**A Piper voice** is one row in `lib/adapters/tts/piper-voices.ts`. Check the
training data's licence first: every voice offered must allow commercial use.
Tests fail if a licence that asks for credit has none.

**An engine** needs a `TtsProvider`, an entry in `lib/adapters/tts/engines.ts`, and
voice ids that cannot collide with another engine's. Engine and voice ids are part
of the rendition key, so once released they are permanent. A voice that is
withdrawn becomes *listen only*, so existing audio keeps playing.

Hear what the rules do to a sentence, as phonemes:

```bash
npx tsx scripts/narration-say.mts "Dr. Smith paid \$5K in 1999."
```
