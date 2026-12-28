import type { KokoroBackend } from "./kokoro-backend";
import { KOKORO_MODEL_ID } from "./kokoro-backend";
import type { KokoroLike, KokoroLoader, RawAudioLike } from "./kokoro";
import { clientLog } from "@/lib/log/client";
import type { LogEvent } from "@/lib/log/types";

/** The worker script, served as a static asset so its import.meta.url points at /vendor/. */
export const KOKORO_WORKER_URL = "/workers/kokoro-worker.js";

/**
 * The slice of Worker this loader actually uses. Narrowing it to this means a
 * test can drive the message protocol with a plain object instead of spawning
 * a real thread and downloading a 326MB model.
 */
export type WorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(
    type: "message" | "error",
    listener: (event: never) => void,
  ): void;
  removeEventListener(
    type: "message" | "error",
    listener: (event: never) => void,
  ): void;
  terminate(): void;
};

type Reply = {
  id?: string;
  type: "loaded" | "generated" | "progress" | "error" | "log";
  fraction?: number;
  audio?: Float32Array;
  samplingRate?: number;
  /** Phoneme tokens the text needed, counted with truncation OFF. */
  tokens?: number | null;
  /** Per-token durations from the timestamped model; null if it did not return them. */
  durations?: Float32Array | null;
  /** The phoneme string the model was fed. */
  phonemes?: string | null;
  name?: string;
  message?: string;
  /** Present only when type === 'log'. The worker has no id for these. */
  event?: LogEvent;
};

/**
 * Runs Kokoro in a Web Worker and presents it as an ordinary KokoroLike, so
 * KokoroTtsProvider and every existing test are unaffected by where inference
 * happens.
 *
 * Measured reason this exists: on the main thread each generate() froze the
 * page 8 times at up to ~1.5s. Because Apple Silicon shares memory between
 * CPU and GPU, that stalls WindowServer and freezes the whole desktop, not
 * just the tab. Moving it here took the longest main-thread stall to 25ms
 * with zero stalls over 50ms, and inference got ~36% faster for no longer
 * contending with the main thread.
 */
/**
 * How long Stop waits for the inference in flight before ending the worker
 * regardless. A segment takes seconds to tens of seconds on the processor;
 * one past this is not coming back.
 */
export const RETIRE_TIMEOUT_MS = 60_000;

export function createWorkerLoader(
  spawn: () => WorkerLike,
  onLog: (event: LogEvent) => void = clientLog,
): KokoroLoader {
  // One worker for the page, not one per provider. SynthesisPanel builds a
  // fresh provider on every Generate click, and a worker each time would
  // strand the 305MB model in memory per click - the same resource exhaustion this
  // change exists to prevent.
  let worker: WorkerLike | null = null;
  // `device:dtype` of the model the worker holds, or is loading.
  let heldKey: string | null = null;
  let nextId = 0;
  // Requests posted and not yet answered, and whether the worker is to end
  // once they are. See retire().
  let inFlight = 0;
  let retireWhenIdle: ReturnType<typeof setTimeout> | null = null;

  function ensure(): WorkerLike {
    if (!worker) worker = spawn();
    return worker;
  }

  /**
   * Thrown away so the NEXT attempt respawns. A worker that reached the
   * `error` event has had something escape its own try/catch - a failed
   * top-level import of the vendored bundle, an unhandled rejection - and it
   * cannot be trusted to answer again. Leaving the corpse cached means every
   * later request posts into it and waits forever, which is the hang this
   * whole finding is about, just moved one step later.
   */
  function discardWorker(): void {
    // TERMINATED, not just forgotten. A Worker is not garbage: dropping the
    // last reference to one does not stop the thread, and this one is
    // holding the 326MB model plus whatever arenas ONNX Runtime has grown
    // under it. Nulling the field alone left that resident for the life of
    // the tab, invisible - and the next request spawned a second worker
    // beside the first, so a page that hit this twice held three models.
    //
    // Safe to call on a worker that has already died: terminate() on a
    // dead Worker is a no-op, and a spawn stub in a test may not implement
    // it at all, which must not turn a recoverable error into a thrown one.
    try {
      worker?.terminate();
    } catch {
      // Nothing to do about a worker that will not die, and the discard
      // itself must still happen.
    }
    worker = null;
    heldKey = null;
    if (retireWhenIdle !== null) clearTimeout(retireWhenIdle);
    retireWhenIdle = null;
  }

  /**
   * Ends the worker for Stop - but never in the middle of an inference.
   *
   * Terminating a worker while its WebGPU work was still in flight took the
   * whole tab down (when Kokoro still ran on the graphics card): the reader pressed Stop and the page died under them,
   * so the run's own cleanup never ran and the next page reported it as an
   * out-of-memory crash.
   * So the request in flight is left to finish (its caller has already
   * stopped waiting - the runner races it against the abort) and the
   * worker ends when it answers. A Generate in the meantime wants the
   * worker again and cancels the ending; one that never answers is ended
   * anyway after RETIRE_TIMEOUT_MS.
   */
  function retire(): void {
    if (!worker) return;
    if (inFlight === 0) return discardWorker();
    if (retireWhenIdle !== null) return;
    retireWhenIdle = setTimeout(discardWorker, RETIRE_TIMEOUT_MS);
  }

  /** One request, one reply, one listener - removed on both paths. */
  function request<T>(
    message: { type: string; payload?: unknown },
    onReply: (
      reply: Reply,
      settle: (value: T) => void,
      fail: (err: Error) => void,
    ) => void,
    onProgress?: (fraction: number) => void,
  ): Promise<T> {
    const w = ensure();
    const id = `req-${(nextId += 1)}`;
    inFlight += 1;

    return new Promise<T>((resolve, reject) => {
      // Both listeners come off together: a request that settled via one must
      // not leave the other attached. Across 448 chunks and ~1,716 generate
      // calls, one stray listener per call is a real leak.
      const done = () => {
        w.removeEventListener("message", listener as (e: never) => void);
        w.removeEventListener("error", onError as (e: never) => void);
        inFlight = Math.max(0, inFlight - 1);
        // Stop asked for this worker to end; this was what it waited for.
        if (inFlight === 0 && retireWhenIdle !== null && worker === w) discardWorker();
      };

      // Without this the promise below simply never settles when the worker
      // dies: the only listener was for `message`, and a dead worker sends
      // none. The panel then sits on "Preparing the voice model..." with
      // `running` stuck true, because the runner's `finally` is downstream of
      // an await that never returns. Stop was the only way out.
      //
      // NOT covered by this, deliberately: a worker the browser reaps under
      // memory pressure fires no event at all, so only a timeout would catch
      // it - and there is no measurement here to set one from. Inference is
      // seconds to tens of seconds a segment on the processor, and a timeout guessed too low aborts work that was fine.
      // Recorded as a known gap rather than papered over with a number.
      const onError = (event: { message?: string }) => {
        done();
        discardWorker();
        reject(
          new Error(event?.message ?? "The speech worker stopped unexpectedly"),
        );
      };

      const listener = (event: { data: Reply }) => {
        const reply = event.data;
        if (!reply) return;

        // Log messages carry no id, exactly like progress. This check must
        // come before the id check below: an id-less message that fell
        // through to it would be compared against whichever request happens
        // to be in flight and could resolve or reject it - turning a
        // diagnostic message into a corrupted inference result.
        if (reply.type === "log") {
          if (reply.event) onLog({ ...reply.event, origin: "worker" });
          return;
        }

        // Progress carries no id: it belongs to whichever load is running.
        if (reply.type === "progress") {
          if (onProgress) onProgress(reply.fraction ?? 0);
          return;
        }

        // Ignore replies to other in-flight requests, so two concurrent
        // generate calls can never resolve with each other's audio.
        if (reply.id !== id) return;

        if (reply.type === "error") {
          done();
          const err = new Error(reply.message ?? "Worker error");
          err.name = reply.name ?? "Error";
          reject(err);
          return;
        }
        onReply(
          reply,
          (value) => {
            done();
            resolve(value);
          },
          (err) => {
            done();
            reject(err);
          },
        );
      };

      w.addEventListener("message", listener as (e: never) => void);
      w.addEventListener("error", onError as (e: never) => void);
      w.postMessage({ id, ...message });
    });
  }

  function loadInto(
    backend: KokoroBackend,
    onProgress?: (fraction: number) => void,
  ) {
    return request<void>(
      {
        type: "load",
        payload: {
          modelId: KOKORO_MODEL_ID,
          device: backend.device,
          dtype: backend.dtype,
        },
      },
      (reply, settle, fail) => {
        if (reply.type === "loaded") settle(undefined);
        else fail(new Error(`Unexpected reply to load: ${reply.type}`));
      },
      onProgress,
    );
  }

  const loader: KokoroLoader = async function load(
    backend: KokoroBackend,
    onProgress?: (fraction: number) => void,
  ): Promise<KokoroLike> {
    // The worker keeps whatever model it loaded first and answers any later
    // `load` with "already loaded", whatever device or dtype is asked for.
    // So a reader who switches from the graphics card to the processor
    // would otherwise keep generating on the graphics card, the switch
    // silently doing nothing. Ending the worker is the only way to change
    // the model it holds.
    const key = `${backend.device}:${backend.dtype}`;
    // Wanted again: a Stop's pending ending would kill the run starting now.
    if (retireWhenIdle !== null) {
      clearTimeout(retireWhenIdle);
      retireWhenIdle = null;
    }
    if (worker && heldKey !== key) discardWorker();
    // Recorded when the load is asked for, not when it finishes: a second
    // click while this one is still downloading is the same backend and
    // must reuse the worker, not tear down a download in progress. A load
    // that dies discards the worker, which clears this with it.
    heldKey = key;
    await loadInto(backend, onProgress);

    return {
      async generate(
        text: string,
        opts: { voice: string },
      ): Promise<RawAudioLike> {
        return request<RawAudioLike>(
          { type: "generate", payload: { text, voice: opts.voice } },
          (reply, settle, fail) => {
            if (reply.type !== "generated" || !reply.audio) {
              fail(new Error(`Unexpected reply to generate: ${reply.type}`));
              return;
            }
            settle({
              audio: reply.audio,
              sampling_rate: reply.samplingRate ?? 24000,
              tokens: reply.tokens ?? null,
              durations: reply.durations ?? null,
              phonemes: reply.phonemes ?? null,
            });
          },
        );
      },
    };
  };
  loader.terminate = retire;
  return loader;
}

/** Spawns the real module worker. Separate so tests never touch the DOM API. */
export function spawnKokoroWorker(): WorkerLike {
  return new Worker(KOKORO_WORKER_URL, {
    type: "module",
  }) as unknown as WorkerLike;
}
