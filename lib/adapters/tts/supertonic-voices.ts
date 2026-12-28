import type { Voice } from './types'

/**
 * Supertonic 3's ten preset voices. Ids are persisted in the rendition key
 * (`supertonic`, voice id), so an id is never renamed. The model speaks 31
 * languages; the catalogue offers English until book language is detected.
 *
 * Generated on the GPU through WebGPU, which is what the voice picker's GPU
 * mark says (voiceCompute in engines.ts). Piper, beside it, runs on the
 * processor.
 */
export const SUPERTONIC_VOICES: Voice[] = [
  // The model card names no accent or character, so each description says only
  // what was measured: the median pitch of the voice's audition clip, 2026-11-18
  // (M5 83 Hz ... M1 136 Hz; F5 157 Hz ... F2 205 Hz). The names are ours.
  { id: 'supertonic-m1', name: 'Felix', description: 'male, higher pitch' },
  { id: 'supertonic-m2', name: 'Gideon', description: 'male, deep' },
  { id: 'supertonic-m3', name: 'Rhys', description: 'male, low' },
  { id: 'supertonic-m4', name: 'Theo', description: 'male, mid pitch' },
  { id: 'supertonic-m5', name: 'Silas', description: 'male, deepest' },
  { id: 'supertonic-f1', name: 'Willa', description: 'female, mid pitch' },
  { id: 'supertonic-f2', name: 'Freya', description: 'female, high pitch' },
  { id: 'supertonic-f3', name: 'Ines', description: 'female, low-mid pitch' },
  { id: 'supertonic-f4', name: 'Odette', description: 'female, mid pitch, even' },
  { id: 'supertonic-f5', name: 'Marta', description: 'female, low pitch' },
]

const SUPERTONIC_IDS = new Set(SUPERTONIC_VOICES.map((v) => v.id))

export function isSupertonicVoice(voiceId: string): boolean {
  return SUPERTONIC_IDS.has(voiceId)
}

/** The voice style file's name in the model repository: `supertonic-m1` -> `M1`. */
export function supertonicStyleName(voiceId: string): string {
  if (!isSupertonicVoice(voiceId)) throw new Error(`Not a Supertonic voice id: ${voiceId}`)
  return voiceId.slice('supertonic-'.length).toUpperCase()
}

/**
 * Pinned to a revision, not `main`: the repository is archived, and what the
 * app was tested against is what a reader downloads. Fetched with CORS, which
 * satisfies the app's COEP require-corp.
 */
export const SUPERTONIC_HF_BASE =
  'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46'

/** The four networks, with their size in MB, for one progress bar over all of them. */
export const SUPERTONIC_MODEL_FILES = [
  { path: 'onnx/duration_predictor.onnx', mb: 3.7 },
  { path: 'onnx/text_encoder.onnx', mb: 36.4 },
  { path: 'onnx/vector_estimator.onnx', mb: 256.5 },
  { path: 'onnx/vocoder.onnx', mb: 101.4 },
] as const

/** The download a reader pays once for all ten voices. */
export const SUPERTONIC_MODEL_MB = 400
export const SUPERTONIC_MODEL_SIZE_LABEL = '400MB'

/** Denoising steps per sentence. 8 is Supertonic's default: 4 is about 1.5x faster and sounds rougher. */
export const SUPERTONIC_STEPS = 8
export const SUPERTONIC_SPEED = 1.05

/** The longest text handed to the model in one call; its own chunker cuts at the same length. */
export const SUPERTONIC_MAX_PIECE_CHARS = 300
