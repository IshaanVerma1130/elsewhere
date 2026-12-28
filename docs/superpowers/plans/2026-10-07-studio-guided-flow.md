# Audio Studio: guided flow, specs, icons, recommendation — Plan

Covers requests 2, 3, 7, 8, 9. Branch `feat/studio-guided-flow`.

**Status:** design approved 2026-10-07. Built in full (Kokoro is the proven path). In V2 this flow applies to the optional Studio (generate) mode; device-voice mode has only voice + Play.

## Facts

- `components/synthesis/AudioStudioDrawer.tsx` (1203 lines) is a `Sheet`. Today its sections are: Voice (sr-only heading), **Generate**, **On this device** (a "Runs on" row and "Voice model" row), **Export**, **Where it lives**, plus a danger zone. `SECTION_HEADING` is the shared style.
- Choices already exist as props: `voiceId/onVoiceChange`, `onChooseDevice` (GPU/CPU; offered only on non-handheld devices with a GPU, see `2026-10-05-device-choice.md`), `generateStoreChoice/onGenerateStoreChoice` ('cloud' | 'device', offered only when `presence.kind === 'no-audio'`), `onStart`, `onStartChapter`.
- `lib/capability.ts` has `assess(facts)` → verdict `ready | slow | tight | unsupported` with reasons. `DeviceFacts` = `{ gpu, storageHeadroom, memoryGb }`.
- `lucide-react` is already used in the drawer.

## The flow (request 7)

Four numbered steps, in this order:

1. **Select your voice** → a **Select** button confirms it. Collapses to "Voice · Heart ✓ Change".
2. **Select generation method** → Graphics card / Processor (device choice). Skipped, with a one-line note, where the device can only do one.
3. **Select storage** → Cloud / This device (with the fit preview that exists). Skipped where the book already has a home.
4. **Generate** → the button (plus "Just this chapter").

Behaviour: an accordion, one step open at a time, each completed step shows a summary with Change. Any step can be reopened. Step 4 is disabled with "Select a voice first" etc. until earlier steps are confirmed. If the book already has audio in the current voice (`ready > 0`), steps start confirmed so a returning reader sees just the summary and Generate. Export, Where it lives and the danger zone stay below as unnumbered "After" sections.

State: a small `useStudioSteps` hook (`confirmed: {voice, method, storage}`, `open: 1..4`) with a pure `nextOpenStep(...)` function so the ordering is testable.

## Specs (request 2)

New "Your device" card, shown at step 2 (and summarised in the recommendation). All measured, not sniffed:

- Generates on: GPU adapter name (`adapter.info`) or "Processor"
- CPU threads: `navigator.hardwareConcurrency`
- Memory: `navigator.deviceMemory` (Chrome only; omit the row elsewhere)
- Free space: `navigator.storage.estimate()`
- Voice model: cached / download size (existing row)
- Verdict line from `assess()`
- Optional later: "≈ N hours for this book" using the real-time factor measured on this device's last run (store it in localStorage after a run). Not shown before a first run; no guessing.

Extract this into `components/synthesis/DeviceSpecs.tsx` so the drawer file doesn't grow further.

## Icons (request 3)

lucide icons on each step header and spec row: `AudioLines` voice, `Cpu` method, `HardDrive`/`Cloud` storage, `Play` generate, `Gauge` speed, `MemoryStick` memory, `Download` export, `Trash2` danger. Decorative: `aria-hidden`. Step state uses `Check`.

## Recommendation (request 8)

Pure function `recommend(facts, assessment, presence, bookSize) → { method, storage, scope, why[] }` in `lib/synthesis/recommend.ts`:

- Handheld → method Processor, scope "this chapter first", why: "Phones heat up and may pause when you leave; start with one chapter."
- GPU and not handheld → Graphics card (processor if the user prefers smooth; mention in why).
- No GPU, desktop → Processor.
- Storage → Cloud if the fit preview passes quota, else This device.
- `verdict === 'slow' | 'tight'` → scope "This chapter first, then the rest".

UI: a "Recommended for this device" card above step 1 with its reasons and a **Use recommended** button that confirms steps 2–3 and opens step 4. Each step's matching option also carries a "Recommended" tag. Never forced.

## Close on generate (request 9)

Close the drawer when the run actually starts, not on click: an effect in the drawer watches `running` flip false→true while open and calls `close()`. A blocked start (wrong device, no reservation, quota) then keeps the drawer open so the reason is visible. The Sheet stays mounted when closed (Export depends on that), so only `open` changes. Applies to "Just this chapter" too. Depends on global-generation so closing the drawer doesn't imply leaving the run behind.

## Tasks

1. `lib/synthesis/recommend.ts` + test.
2. `DeviceSpecs.tsx` and the facts gathering.
3. Step accordion (`useStudioSteps`, `nextOpenStep`) and refactor of the drawer sections into steps.
4. Icons.
5. Recommendation card.
6. Close-on-run-start effect.

## Tests (few)

- `recommend()`: handheld/GPU/no-GPU/quota-fail cases in one table test.
- `nextOpenStep`: a skipped step 2 or 3 doesn't strand the flow.
- Drawer: closes on `running` true; stays open when the start is blocked.

Verify the final UI in system Chrome and at phone width. `build:verify` before the PR.

## As built (tasks 1-6, `feat/studio-guided-flow`)

Where the plan's assumptions did not hold:

- **Handheld does not mean Processor.** The plan recommended the processor on a handheld. The app refuses it there (`allowProcessor: !handheld`, `HANDHELD_NEEDS_GPU`), so the recommendation would have led into a dead end. A handheld with a graphics card is recommended the graphics card (with "one chapter first"); a handheld without one gets no recommendation at all (`recommend()` returns null), and its method step says generating is not available here.
- **`recommend()` needs `handheld`.** `DeviceFacts` has no such field (it is about input, not something `measure()` reads), so it is a separate input. The signature is an object, not four positional arguments, and takes `estimateBytes` and `cloudFreeBytes` in place of `bookSize`.
- **"Where it lives" comes before "Export"** in the drawer, not after as the Facts listed it. Both stay below the steps, unnumbered.
- **Specs live in `measure()`.** `DeviceSpecs` (the data) extends `DeviceFacts` with `gpuName` and `threads`, so `assess()` is unchanged. The card is asked again on every open (free space moves while the Studio is closed), by `hooks/useDeviceSpecs.ts`. The "≈ N hours for this book" row and the `Gauge` speed icon are not built (the plan marked them "optional later"); `Gauge` is on the thread-count row instead.
- **A skipped step stays visible.** It folds to its answer with "Details" rather than disappearing, because the "Your device" card lives in the method step and a processor-only computer still needs to see it. Step 3 is hidden only when there is no home to show (presence unread). Steps are numbered by what is shown, so a hidden storage step makes Generate step 3.
- **"Use recommended" does not confirm the voice.** It confirms steps 2-3 and opens whichever step is next, which is the voice if it has not been selected. Opening Generate straight away would have been a disabled button.
- **Generate is folded until it is reached**, so a refused cloud start (quota) had its reason only in the folded storage step: the Studio stayed open on a press that visibly did nothing. The reason is now also printed in the Generate step, with a way back to the storage step. Found in the browser check, not in a test.
- **Close on start uses the run store, not the `running` prop.** The effect watches this book's phase leave idle while the drawer is open (`wasStartedHere` ref), so opening the Studio onto a run already going (from the dock) does not close it.
- **Existing tests:** a fresh book now opens on the voice step, so four tests that reached Generate or the method choice without answering the voice gained a "Select" press (setup only): the drawer's "refuses to generate when this device has nowhere to store the audio" and "offers the graphics card or the processor", the panel's "states the fp32 size for a device with WebGPU instead" and "starts a run from Generate remaining". The drawer test's `beforeEach` also resets the run store.
