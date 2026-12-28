# Generation that outlives the page — Plan

**Goal:** Generation keeps running when the reader goes back to the Library (or opens another book), a progress bar shows which book is generating, only one book generates at a time, and the only thing that stops it is closing the tab — with a confirmation. Branch `refactor/run-controller`, then `feat/generation-dock`.

## Why it stops today (verified)

`components/synthesis/SynthesisPanel.tsx` (~L401–422) aborts `controllerRef` on unmount, and the Library link is a `next/link`, so leaving the book page unmounts the panel and kills the run. `stores/synthesisStore.ts` is only a *remote control* onto the panel; its header comment says the panel must stay sole owner because "that machinery is what survives a four-hour render". This plan changes that deliberately, so it is staged to keep behaviour identical at each step.

## Confirmed

Approach A (module-level run controller + layout dock) was chosen over parallel routes and a worker-based run. Full build, because Kokoro is the proven path while V2 device voices are still being proven.

## Key insight

`lib/synthesis/browser-runner.ts` is already a plain module that emits `RunnerEvent`s; the model worker loader is already a page-level singleton; `UploadQueueHost` and `GlobalPlayer` already live in the root layout. Module scope survives client-side navigations. So the run can move to a **module-level controller** without lifting state into React.

## Design

- `lib/synthesis/run-controller.ts`: singleton holding the `AbortController`, run promise, wake lock, heartbeat/interrupted-run marker. API: `start(request): StartResult`, `stop()`, `stopAndWait()`.
  - `request` is everything the panel assembles at click time today (book id/title, voice, backend, provider options, audio store + `userId`, cloud/device choice). The controller does not read React state.
  - **One at a time:** `start` for a different book while one is active returns `{ blocked: 'busy', activeBookId, title }`; for the same book it's a no-op.
- `stores/runStore.ts` (zustand): the controller *pushes* `{ bookId, title, voiceId, ready, total, phase, error }`. Single writer, so no drift (the same rule the old store's comment set).
- `SynthesisPanel` becomes a view: subscribes to `runStore` for its own book, calls `controller.start/stop`. The unmount abort is removed. Stop stays explicit.
- `components/synthesis/GenerationDock.tsx` mounted in `app/layout.tsx` beside `GlobalPlayer`: "Generating *Title* · 42% · Stop", a progress bar, and the title links to the book. Hidden when idle. Position so it does not collide with the player bar. Check on the phone layout.
- `BookCard` shows a thin progress bar when `runStore.bookId` matches.
- Studio, when another book is active: Generate is disabled with "Generating *Other title*. Finish or stop it first" and a link.
- **Tab close:** while `phase` is active, register `beforeunload` (`preventDefault` + `returnValue`). Browsers show only their generic prompt, and custom text is not possible. Remove the listener when idle. In-app navigation never prompts.
- Sign-out while generating: handled by the confirm copy in signout-confirm.
- Interrupted-run marker and resume (`lib/synthesis/interrupted-run.ts`) stay as the crash/reload safety net.

## Staged tasks

1. **Extract, no behaviour change.** Move start/stop/wake-lock/heartbeat out of `SynthesisPanel` into the controller; the panel calls it. Panel still aborts on unmount at this stage. Existing panel tests must pass unchanged. (`npm test` full + `build:verify`.)
2. **Add `runStore`**, controller pushes into it, panel reads from it. Retire `synthesisStore`'s handle only after the running-head chip (`HeadGenerate`) reads the new store.
3. **Drop the unmount abort** and add `GenerationDock` + `BookCard` bar. This is the user-visible change.
4. **One-at-a-time** guard and the Studio message.
5. **`beforeunload`** guard.

## Risks

- A four-hour render is the most expensive thing in the app to break, so task 1 gets a real long-ish run in system Chrome before PR (per the verify-locally rule).
- Anything the panel gets from props that goes stale after the page is gone (voice list, `userId`) must be captured in `request`. Check the `userId` stamp on outbox entries especially (cloud-home runs).
- Navigating to a *different* book's page while running: that panel mounts as "idle for this book" and must not offer to start a second run.

## Tests (few)

- Controller: a second `start` for another book is refused while one is active (the decision the feature adds).
- Regression: the run is not aborted when the panel unmounts (the exact bug).
- `beforeunload` registered only while active.

## As built (tasks 2-5, `feat/generation-dock`)

Where the plan's assumptions did not hold:

- **The `synthesisStore` handle could not be retired.** The transport (`PlayerBar`) and `FinishPanel` open the Studio through it, and the running head shows the *page's* count (server manifest plus what this browser holds), which is not the run's. It stays, narrowed to `{ bookId, ready, total, voicedMs, start, stop, openStudio }`; `running` and `stopAndWait` moved to the run store and the controller.
- **The run store needs more than the plan's fields.** `modelProgress` was added, since a panel mounted mid-run (back from the Library) has to show the model download, and so does the dock.
- **Progress alone was not enough to route through the store.** The panel's notices (quota, stalls, refusals, aborted, the backend the model really loaded on, the end-of-run refreshes) are per-panel UI. They now come from `runController.subscribe(bookId, listener)`, which the panel holds while mounted. `RunRequest` carries no callbacks into a component. The progress floor (`base`/`outside`) travels in the request, and the controller computes the count.
- **`announceRenditionProgress` moved into the controller**, so a transport playing the generating book hears new audio while the reader is on another page.
- **Tests:** the run now outlives the component, so a run one test leaves behind (some fakes never answer) would still be going in the next test. `runController.resetForTests()` lets go of it; `SynthesisPanel.test.tsx` and `run-controller.test.ts` call it in `afterEach`. The old "aborts the run on unmount" test was reversed into the regression test.
- **Busy refusal releases the refused request's reservation.** The panel checks the run store before reserving, but a start can still race the check, so the controller lets go of what the refused request reserved. A same-book start is a no-op that returns the live run's `ended`. It never releases anything, because that DELETE would release the live run's own reservation.
- **Browser check on a phone:** an emulated phone (touch, no WebGPU) is refused generation by design (`HANDHELD_NEEDS_GPU`). The 390 px dock check started its run at desktop size and then narrowed the window.
