import { synthesizeBook, type RunnerEvent } from '@/lib/synthesis/runner'
import { synthesizeBookInBrowser } from '@/lib/synthesis/browser-runner'
import type { BrowserAudioStore } from '@/lib/audio/browser-store'
import type { TtsProvider } from '@/lib/adapters/tts/types'
import { engineForVoice } from '@/lib/adapters/tts/engines'
import { holdWakeLock } from '@/hooks/useWakeLock'
import { markRunStarted, markRunGenerating, markRunAway, clearRun } from '@/lib/synthesis/interrupted-run'
import { announceRenditionProgress } from '@/lib/player/rendition-events'
import { useRunStore, IDLE_RUN, type RunState } from '@/stores/runStore'

/**
 * Everything a run needs, assembled by the panel at the moment Generate is
 * pressed. The controller reads nothing else: no React state, no props, so
 * nothing here can go stale while the run is going.
 *
 * Nothing in here calls back into the panel that built it. The run outlives
 * that panel (the reader goes back to the Library), so its progress goes to
 * the run store, and a panel that wants the run's news - this one, or one
 * mounted later for the same book - subscribes for it (`subscribe`).
 */
export type RunRequest = {
  bookId: string
  /** For the dock and the "Generating ..." line on other pages. */
  title: string
  /** The passages to walk - the whole book, or one chapter's. */
  chunkIds: string[]
  voiceId: string
  /** Passages in the whole book: what `ready` in the run store is out of. */
  total: number
  /**
   * What the readout may never drop below, and what lies outside this run.
   * `base` is what had audio when the run began; `outside` is what had
   * audio beyond a chapter run's own passages (0 for a whole-book run).
   * See `countReady`.
   */
  floor: { base: number; outside: number }
  /** True for a run in this browser (Kokoro or Piper, by voice); false runs on the server. */
  browser: boolean
  /** This browser's audio store, and the account stamped on what it queues. */
  local: { store: BrowserAudioStore | null; userId: string; onStored: (chunkId: string) => void }
  /**
   * The caller reserved cloud space for this run (POST .../reservation).
   * Released here if the run ends before any passage was counted, since
   * such a run never reaches the point where the upload queue settles it.
   */
  reservedHere: boolean
}

/** What a page showing this book hears about its run, beyond the numbers in the run store. */
export type RunNotice =
  /** Every runner event, after the controller has noted what it needs. */
  | { type: 'event'; event: RunnerEvent }
  /** The voice model is loaded, so it is now in this browser's cache. */
  | { type: 'model-loaded' }
  /** The run has ended (any ending); the marker is already cleared. */
  | { type: 'ended' }
  /** The unused reservation has been released. */
  | { type: 'reservation-released' }

const listeners = new Map<string, Set<(notice: RunNotice) => void>>()

/**
 * Hears this book's run news until the returned function is called. A
 * panel subscribes on mount and unsubscribes on unmount, so the run never
 * calls into a component that is gone.
 */
export function subscribe(bookId: string, listener: (notice: RunNotice) => void): () => void {
  let set = listeners.get(bookId)
  if (!set) listeners.set(bookId, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(bookId) === set) listeners.delete(bookId)
  }
}

function notify(bookId: string, notice: RunNotice): void {
  for (const listener of [...(listeners.get(bookId) ?? [])]) listener(notice)
}

/**
 * The count the run store shows. `done` is absolute over the run's own
 * passages (each runner counts every id it walks, cached ones included),
 * so `base + done` overcounts ("470 of 448"); both runners walk from the
 * start, so early in a resumed run `done` is below what already exists,
 * and `base` is the floor. A chapter run's `done` covers that chapter
 * alone; `outside` puts the rest of the book back. The two are disjoint.
 */
function countReady(floor: RunRequest['floor'], done: number, made: number, total: number): number {
  // base + made: a continued run starts at the reader's chapter, ahead of
  // what exists, and `done` alone left the count frozen at `base` until
  // the walk got past it. Capped, because `base` can include audio this
  // browser no longer holds and a run then makes again.
  return Math.min(total, Math.max(floor.base + made, floor.outside + done))
}

/** The run store's one-line account of an early ending, for surfaces that are not the panel. */
function endingMessage(event: RunnerEvent): string | null {
  switch (event.type) {
    case 'quota':
      return event.reason === 'storage' ? 'This device ran out of space for audio.' : 'This month’s narration is used up.'
    case 'stalled':
      return `${event.failures} passages in a row failed.`
    case 'blocked':
      return 'The run could not start.'
    default:
      return null
  }
}

// Module scope, so the run is not owned by whichever component started it.
let active: AbortController | null = null
let runPromise: Promise<unknown> | null = null

/**
 * The run that owns the run store, from `start` until its whole tail is
 * over. A run's writes go through `push`, which drops them once this has
 * moved on, so a run that was let go (resetForTests) can never write over
 * the one that replaced it.
 */
type Current = { bookId: string; title: string; ended: Promise<void> }
let current: Current | null = null

/**
 * Closing or reloading the tab is the one thing that ends a run without
 * Stop, so while one is going the browser asks first. Browsers show only
 * their own generic prompt; custom text is not possible. Registered only
 * while a run is live: a tab with nothing generating closes without a
 * question. In-app navigation never fires this, so it never prompts there.
 */
function warnBeforeUnload(event: BeforeUnloadEvent): void {
  event.preventDefault()
  // Older Chrome and Safari prompt only when this is set.
  event.returnValue = ''
}

function push(token: Current, state: Partial<RunState>): void {
  if (current === token) useRunStore.setState(state)
}

/**
 * What `start` did. `ended` resolves once all of the run is over -
 * including the release of a reservation it never used - and rejects if
 * the run itself throws.
 */
export type StartResult =
  | { blocked: null; ended: Promise<void> }
  /** Another book is generating; nothing was started. */
  | { blocked: 'busy'; activeBookId: string; title: string }

/**
 * Starts a run - one book at a time. While a run is going (its tail
 * included), a request for another book is refused with what is going,
 * and one for the same book starts nothing and hands back the live run's
 * ending. Two runs would share one GPU, one wake lock and one store, and
 * the dock has room to say one thing.
 */
export function start(request: RunRequest): StartResult {
  if (current) {
    if (current.bookId === request.bookId) return { blocked: null, ended: current.ended }
    // The caller may have reserved cloud space for the run it asked for;
    // nothing will ever use it, so it is let go rather than left to lock
    // that book out of every other device until the sweep.
    if (request.reservedHere) void releaseReservation(request)
    return { blocked: 'busy', activeBookId: current.bookId, title: current.title }
  }
  const token = { bookId: request.bookId, title: request.title } as Current
  current = token
  window.addEventListener('beforeunload', warnBeforeUnload)
  useRunStore.setState({
    bookId: request.bookId,
    title: request.title,
    voiceId: request.voiceId,
    ready: request.floor.base,
    made: 0,
    total: request.total,
    phase: request.browser ? 'preparing' : 'generating',
    modelProgress: null,
    error: null,
  })
  const ended = (async () => {
    try {
      await finish(request, await run(request, token))
    } catch (err) {
      push(token, { error: err instanceof Error ? err.message : String(err) })
      throw err
    } finally {
      push(token, { phase: 'idle', modelProgress: null })
      if (current === token) {
        current = null
        window.removeEventListener('beforeunload', warnBeforeUnload)
      }
    }
  })()
  token.ended = ended
  // The whole tail, release included: stopAndWait (sign-out, a move)
  // must not go on while this run's reservation is still being let go.
  runPromise = ended
  return { blocked: null, ended }
}

/** What follows the run itself: letting go of a reservation it never used. */
async function finish(request: RunRequest, { endedBeforeWork }: { endedBeforeWork: boolean }): Promise<void> {
  // I6, belt and braces: a run that blocked or was stopped before doing
  // any work (the move marker, say, or a Stop during the model load)
  // never reached cloud mode, so the runner never signals the queue to
  // settle - the reservation just made for it would sit live and refuse
  // the very move that blocked it. Released here, device-scoped (P5-4)
  // so it can only ever release this device's own.
  if (request.reservedHere && endedBeforeWork) await releaseReservation(request)
}

async function releaseReservation(request: RunRequest): Promise<void> {
  const store = request.local.store
  if (!store) return
  try {
    const deviceId = await store.deviceId()
    await fetch(`/api/books/${request.bookId}/reservation`, {
      method: 'DELETE',
      headers: { 'x-device-id': deviceId },
    })
  } catch {
    // Best effort: the sweep expires an abandoned reservation anyway.
  }
  notify(request.bookId, { type: 'reservation-released' })
}

/**
 * Lets go of whatever run is current without waiting for it: aborts it and
 * empties the run store. For tests only, whose fake fetches can leave a run
 * waiting forever on a promise that ignores the abort - and since the run
 * outlives the component that started it, the next test would find it
 * still going.
 */
export function resetForTests(): void {
  active?.abort()
  active = null
  runPromise = null
  current = null
  window.removeEventListener('beforeunload', warnBeforeUnload)
  useRunStore.setState(IDLE_RUN)
}

export function stop(): void {
  forgetStoppedRun()
  active?.abort()
}

/**
 * The reader pressed Stop, so this run has an ending: its marker goes now,
 * not in the run's `finally`. Stopping tears the speech worker down, and a
 * tab that dies during that teardown never reaches the `finally` - the
 * next page then found a marker saying "running, reader present" and told
 * the reader the device had run out of memory, for a run they had stopped
 * themselves.
 */
function forgetStoppedRun(): void {
  if (active && current) clearRun(current.bookId)
}

/**
 * I5 (final review): Stop, then wait for the run to actually end. The
 * runner clears its heartbeat in its own `finally`, which settles before
 * the run promise does - so once this resolves, a move no longer sees a
 * run in progress and refuses with "Stop generating first".
 */
export async function stopAndWait(): Promise<void> {
  forgetStoppedRun()
  active?.abort()
  await runPromise?.catch(() => {})
}

/**
 * The run itself. Resolves with `endedBeforeWork: true` when it ended -
 * blocked, or stopped by the reader - before a single passage was counted,
 * so nothing of it was ever uploaded (I6, final review).
 */
async function run(request: RunRequest, token: Current): Promise<{ endedBeforeWork: boolean }> {
  const { bookId, browser, local } = request
  let progressed = false
  let endedBeforeWork = false
  // Written before any work so a crash in the very first chunk still
  // leaves a trace. Cleared in the `finally` below for every ending the
  // code actually reaches, so a surviving marker means exactly one thing:
  // nobody got to the ending.
  markRunStarted(bookId, request.voiceId, browser)

  const controller = new AbortController()
  active = controller

  // A run is ~4 hours of inference; idle sleep partway through kills it.
  const releaseWakeLock = holdWakeLock()

  // Whether the reader is still on the page while a run is live - the one
  // fact that tells a browser killing the tab apart from the reader leaving
  // it (see crashedRun). pagehide fires on a close or a reload; a tab killed
  // for memory fires nothing, so its marker still says "here".
  const onVisibility = () => markRunAway(bookId, document.visibilityState === 'hidden')
  const onPageHide = () => markRunAway(bookId, true)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onPageHide)

  const handle = (event: RunnerEvent): void => {
    if (event.type === 'progress') progressed = true
    // Stopped during the model load, or while the runner was still
    // confirming the home, or blocked before it began: the runner never
    // reached cloud mode, so it never signals runEnded, and the
    // reservation the caller just made would stay live - refusing every
    // other device a reservation for this book until the page next loads.
    if ((event.type === 'aborted' || event.type === 'blocked') && !progressed) endedBeforeWork = true
    if (event.type === 'progress') {
      push(token, { ready: countReady(request.floor, event.done, event.made, request.total), made: event.made })
    }
    // Tell the player new audio exists, whichever page it is on: without
    // this its timeline stays frozen at whatever existed when it loaded.
    // 'done' too - the last few passages land after the listener's final
    // throttled refresh.
    if (event.type === 'progress' || event.type === 'done') announceRenditionProgress(bookId)
    const message = endingMessage(event)
    if (message) push(token, { error: message })
    notify(bookId, { type: 'event', event })
  }

  try {
    if (browser) {
      // Imported dynamically so neither engine's runtime lands in the
      // server bundle - only the browser branch ever evaluates this. The
      // voice decides the engine, and each engine loads differently (one
      // Kokoro model serves every Kokoro voice, one Supertonic model all of
      // its; Piper is a model per voice).
      let provider: TtsProvider & { dispose(): void }
      let load: (onProgress: (fraction: number) => void, signal: AbortSignal) => Promise<unknown>
      const engine = engineForVoice(request.voiceId)
      if (engine === 'supertonic') {
        const { SupertonicTtsProvider } = await import('@/lib/adapters/tts/supertonic')
        const supertonic = new SupertonicTtsProvider()
        provider = supertonic
        load = (onProgress, signal) => supertonic.load(onProgress, signal)
      } else if (engine === 'piper') {
        const { PiperTtsProvider } = await import('@/lib/adapters/tts/piper')
        const piper = new PiperTtsProvider()
        provider = piper
        load = (onProgress, signal) => piper.load(request.voiceId, onProgress, signal)
      } else {
        const { KokoroTtsProvider } = await import('@/lib/adapters/tts/kokoro')
        const kokoro = new KokoroTtsProvider()
        provider = kokoro
        load = (onProgress, signal) => kokoro.load(onProgress, signal)
      }
      controller.signal.addEventListener('abort', () => provider.dispose(), { once: true })
      push(token, { modelProgress: 0 })
      try {
        // Downloading the model with no feedback is indistinguishable from a
        // hang, and a user who reloads mid-download pays the cost twice.
        // The signal goes in too: this is the longest phase of a run by far,
        // and without it Stop would sit inert until the whole model had
        // arrived - which is exactly how it behaved before.
        await load((fraction) => push(token, { modelProgress: fraction }), controller.signal)
        notify(bookId, { type: 'model-loaded' })
        markRunGenerating(bookId)
      } catch (err) {
        // Cancelling during the download is a stop, not a failure. The bytes
        // already fetched stay cached, so pressing Generate again resumes
        // rather than starting the download over.
        if (controller.signal.aborted) {
          handle({ type: 'aborted' })
          return { endedBeforeWork }
        }
        throw err
      } finally {
        push(token, { modelProgress: null })
      }
      push(token, { phase: 'generating' })
      // The panel refuses to start a browser run before its store has
      // opened, so this is only the narrowing TypeScript needs (M3: `local`
      // is not optional on synthesizeBookInBrowser, so this can no longer
      // fall back to an undefined local sink the way it once did).
      if (!local.store) {
        handle({ type: 'error', message: 'Still preparing this browser’s audio storage.' })
        return { endedBeforeWork }
      }
      try {
        await synthesizeBookInBrowser({
          chunkIds: request.chunkIds,
          voiceId: request.voiceId,
          provider,
          onEvent: handle,
          signal: controller.signal,
          local: { store: local.store, bookId, userId: local.userId, onStored: local.onStored },
        })
      } finally {
        // Stop already ends the worker (the abort listener above). A run that
        // finishes, or fails, did not: the worker, and the GPU memory ONNX
        // Runtime grew under it, stayed until the tab closed. Kokoro's did
        // (git: 743cd78c, e7ab3119); Supertonic holds about 0.9 GB there. Piper's
        // worker stays, since the next book reuses the loaded voice and its
        // memory is small.
        if (engine === 'supertonic') provider.dispose()
      }
    } else {
      await synthesizeBook({
        chunkIds: request.chunkIds,
        voiceId: request.voiceId,
        onEvent: handle,
        signal: controller.signal,
      })
    }
  } finally {
    // Every ending the code reaches - finished, stopped, quota-parked,
    // stalled - clears the marker. Only a page that died mid-run leaves
    // one behind.
    clearRun(bookId)
    releaseWakeLock()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    if (active === controller) active = null
    notify(bookId, { type: 'ended' })
  }
  return { endedBeforeWork }
}
