/**
 * The timestamped export: the same weights as Kokoro-82M-v1.0-ONNX, plus a
 * `durations` output giving each phoneme token's length. That output is
 * what read-along timing is built from; the plain export does not have it
 * and was measured no faster (2026-10-13).
 */
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX-timestamped'

/**
 * Kokoro runs on the processor only. WebGPU fp32 took all of a MacBook's
 * unified memory with no way to cap it and stalled the desktop while a book
 * generated; fp16 produced gibberish. q4 on WASM measured 2.15x real time
 * against q8's 1.15x (docs/superpowers/specs/2026-10-13-local-voices-design.md),
 * and the owner chose speed: a reader should not catch up with the
 * generator.
 */
export type KokoroBackend = { device: 'wasm'; dtype: 'q4' }

export const KOKORO_BACKEND: KokoroBackend = { device: 'wasm', dtype: 'q4' }

/** The download, as a label ready to drop into copy. The one place this number is stated. */
export const KOKORO_MODEL_SIZE_LABEL = '305MB'

/** Where narration runs, for either engine, named by the part of the machine doing the work. */
export const LOCAL_BACKEND_LABEL = 'Processor (WASM)'

/**
 * A device held in the hand: its main input is a finger and it has no
 * mouse or trackpad at all. An iPad with a trackpad attached is not one.
 *
 * Asked of the input, not the user agent - the same measured-not-sniffed
 * rule as lib/capability.ts. It decides one thing: whether the processor
 * is an acceptable place to generate. On a phone it is not for Kokoro - a
 * full book on a phone's CPU runs for days, which is not a usable feature.
 */
export function isHandheld(mm: ((q: string) => { matches: boolean }) | undefined = globalThis.matchMedia): boolean {
  try {
    return Boolean(mm?.('(pointer: coarse)').matches && !mm?.('(any-pointer: fine)').matches)
  } catch {
    return false
  }
}

/**
 * Why Generate is refused for this engine, or null when it is offered.
 * Kokoro is not generated in the browser at all any more (it made readers
 * wait about 40 seconds for first audio), on any device and for a resume
 * too; it returns later as server-side Premium voices. Listening is never
 * refused: Kokoro audio a reader already made still plays. A retired Piper
 * voice is refused the same way, and for the same reason: its audio still
 * plays, and its model is never downloaded again.
 */
export function localGenerateBlock({
  engine,
  retired = false,
  webgpu = true,
  handheld = false,
  ipad = false,
}: {
  engine: 'kokoro' | 'piper' | 'supertonic'
  retired?: boolean
  /** Whether this browser has WebGPU, which Supertonic runs on. */
  webgpu?: boolean
  /** Whether this is a phone or a tablet held in the hand (isHandheld). */
  handheld?: boolean
  /** Whether this is an iPad (isIPad), with or without a trackpad. */
  ipad?: boolean
}): string | null {
  if (retired) {
    return 'This voice is retired. Audio already made in it still plays; choose another voice to generate more.'
  }
  if (engine === 'kokoro') {
    return 'Premium voices are not available yet. Audio already made in this voice still plays; choose another voice to generate more.'
  }
  if (engine === 'supertonic') {
    // Refused on every iPad, trackpad or not, on the owner's call: offered
    // there from v0.16.0, these voices were never shown to run on one, and
    // a 400 MB model on a GPU that shares the page's memory is the case
    // where Safari reloads the tab mid-run.
    if (ipad) return 'Supertonic voices are not available on iPad yet. Choose a voice marked CPU to generate on this device.'
    if (handheld) return 'Supertonic voices run on a computer’s graphics card. Choose a voice marked CPU to generate on this device.'
    if (!webgpu) return 'Supertonic voices need a browser with WebGPU, such as current Chrome, Edge or Safari 26. Choose a voice marked CPU, which runs anywhere.'
  }
  return null
}
