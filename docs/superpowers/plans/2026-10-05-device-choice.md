# Choose graphics card or processor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a computer that has WebGPU, the reader chooses where narration is generated — Graphics card or Processor — in the Audio Studio, with the caveats of each said plainly. The choice is remembered per browser and applies from the next run.

**Why (owner, 2026-10-05):** WebGPU generation already runs in a Web Worker, but it saturates the GPU the screen also uses, so the whole laptop stutters (measured: sporadic 1–3 s frame stalls). Since PR #135 the processor path is multithreaded and measured 1.17× real time on an 8-core laptop with zero dropped frames. Some readers will prefer smooth over fast.

## Facts

- `lib/adapters/tts/kokoro-backend.ts`: `WEBGPU_BACKEND {webgpu, fp32}` (326MB), `WASM_BACKEND {wasm, q8}` (92.4MB), `probeKokoroBackend()`, `preferProcessor()`/`prefersProcessor()` (localStorage `audiobook:kokoro-device` = `'wasm'`, today written only by the GPU-crash notice), `isHandheld()`, `KOKORO_BACKEND_LABEL`, `KOKORO_MODEL_SIZE_LABEL`.
- `components/synthesis/SynthesisPanel.tsx` ~L337–360 resolves `kokoroBackend` after mount (`!hand && prefersProcessor() ? WASM : probe`), keeps `backendRef`, builds `new KokoroTtsProvider({ backend, allowProcessor: !handheld })` per run (~L759); `generateOnProcessor()` (~L1003) is the crash notice's switch.
- `components/synthesis/AudioStudioDrawer.tsx` ~L337 "On this device" `<dl>`: a "Runs on" row (`KOKORO_BACKEND_LABEL[kokoroDevice]`) and a "Voice model" row (`modelCached` / `modelSizeLabel`). `lib/model-cache.ts` `modelCached(dtype)`.
- **Bug this feature would expose:** `lib/adapters/tts/kokoro-worker-loader.ts` keeps ONE worker for the page, and `public/workers/kokoro-worker.js` `load()` returns immediately when a model is already loaded (`if (tts) return`), whatever device/dtype is asked for. So a second run on a different backend silently keeps the first model. The loader must remember which backend its worker holds and discard (terminate) the worker when a load asks for a different one.

## Global Constraints

- Branch `feat/device-choice` off `main`. Never commit to `main`; `.env` never staged.
- Offered only when the device is not handheld AND `probeKokoroBackend()` found a GPU. Otherwise nothing new is shown (the "Runs on" row stays as it is).
- Persistence: the same localStorage key. Values `'wasm'` | `'webgpu'`; absent = automatic (GPU when available). Add `setDevicePreference(d: 'webgpu' | 'wasm')` and `devicePreference(): 'webgpu' | 'wasm' | null` (try/catch like the existing pair); keep `preferProcessor`/`prefersProcessor` working (as thin wrappers) so the crash notice is unchanged.
- Resolution as a pure exported function in kokoro-backend.ts: `chooseBackend(pref, handheld, probed: KokoroBackend): KokoroBackend` — handheld → `probed`; `pref === 'wasm'` → `WASM_BACKEND`; otherwise `probed`. SynthesisPanel uses it.
- UI, in the drawer's "On this device" section, replacing the static "Runs on" row when the choice is offered: a `role="radiogroup"` labelled "Generate on", two options (native radio inputs or buttons with `role="radio"`, whichever matches existing patterns in components/ — look for one first), each with its caveat line under the label in `text-ink-soft`, current one checked. Copy, exactly:
  - **Graphics card** — "Fastest. Can make this computer sluggish while it works, because the screen uses the same chip. 326MB download."
  - **Processor** — "Keeps the computer responsive. Slower — about as fast as listening on a recent 8-core laptop, slower with fewer cores — and uses more battery. 92MB download."
  - Size figures come from `KOKORO_MODEL_SIZE_LABEL`, never hard-coded.
  - Under the group, only while a run is in progress: "Applies from the next run." and the radios are disabled.
- Choosing: `setDevicePreference`, update `kokoroBackend` state and `backendRef`, and the "Voice model" row re-checks `modelCached(newDtype)` so it says "Downloads on first run · 92MB" (or Downloaded) for the newly chosen model. Log `clientLog({ level: 'info', event: 'tts.device.chosen', device })`.
- Loader fix: in `createWorkerLoader`, track `heldKey` (`device:dtype`) of the worker's loaded model; at the start of `load(backend)`, if a worker exists and `heldKey` differs, `discardWorker()` first; set `heldKey` after a successful `loadInto`; clear it in `discardWorker`. Recycling keeps the same backend.
- Commit style: lowercase imperative subject under ~60 chars, why-body wrapped at 72, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.
- Never pipe a command whose exit status matters; use `; echo "exit=$?"`. Prefix vitest with `LIMIT_DISK_FLOOR_BYTES=1`.

---

### Task 1: The loader honours a change of backend

**Files:** `lib/adapters/tts/kokoro-worker-loader.ts`, `lib/adapters/tts/__tests__/kokoro-worker-loader.test.ts` (extend; it already has a fake worker/spawn harness)

- [ ] One test, a regression named for the bug: load with WEBGPU_BACKEND, then load with WASM_BACKEND → the first worker was terminated, a second was spawned, and the second worker received a `load` with `{device:'wasm', dtype:'q8'}`; and loading the same backend twice reuses one worker. RED, GREEN, mutation (never discard on change) → fails; revert, `git diff`.
- [ ] Run once: `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run lib/adapters/tts; echo "exit=$?"`.
- [ ] Commit `fix: reload the speech worker when the backend changes`.

### Task 2: The preference and the choice

**Files:** `lib/adapters/tts/kokoro-backend.ts` (+ its test file), `components/synthesis/SynthesisPanel.tsx`, `components/synthesis/AudioStudioDrawer.tsx` (+ the drawer's existing test file if one covers "On this device")

- [ ] One test for `chooseBackend` (decision: a processor preference wins on a computer with a GPU, never on a handheld): `chooseBackend('wasm', false, WEBGPU_BACKEND)` → WASM; `chooseBackend('wasm', true, WEBGPU_BACKEND)` → WEBGPU; `chooseBackend(null, false, WEBGPU_BACKEND)` → WEBGPU. RED/GREEN/mutation (ignore handheld).
- [ ] One test in the drawer (decision: the choice is offered with its caveats and choosing calls back): render with a GPU backend and the choice offered; both options with their caveat text; clicking Processor calls the provided `onChooseDevice('wasm')`. RED/GREEN/mutation.
- [ ] Wire SynthesisPanel: resolve via `chooseBackend(devicePreference(), hand, await probeKokoroBackend())` (keep the existing "a crashed GPU is not probed again" behaviour: if the preference is `'wasm'` and not handheld, skip the probe; but you then need to know whether a GPU exists to OFFER the choice — probe anyway for the offer, just never USE it when the preference is wasm. The probe is `requestAdapter()`, which does not load the model, so it cannot crash a device the way a model load did).
- [ ] Run once: `LIMIT_DISK_FLOOR_BYTES=1 npx vitest run lib/adapters/tts components/synthesis; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: choose graphics card or processor for generating`.

### Task 3 (controller): verify and PR
- [ ] Full suite + `build:verify` once.
- [ ] Chrome: Audio Studio shows "Generate on" with both caveats; choose Processor → Voice model row shows the 92MB model state; generate a passage → worker loads wasm/q8 (network: `model_quantized.onnx` or cache), page stays smooth; switch back to Graphics card → next run loads fp32 on WebGPU. Reload: choice remembered.
- [ ] Push, PR, CI, merge.
