import type { Voice } from './types'

/**
 * Kokoro's own voice ids, verbatim from onnx-community/Kokoro-82M-v1.0-ONNX.
 * These are persisted in the unique key (chunkId, providerId, voiceId), so
 * renaming one orphans every rendition already generated with it.
 *
 * Prefixes: a = American, b = British; f = female, m = male.
 */
export const KOKORO_VOICES: Voice[] = [
  { id: 'af_heart', name: 'Heart', description: 'American female, warm' },
  { id: 'af_alloy', name: 'Alloy', description: 'American female, even' },
  { id: 'af_aoede', name: 'Aoede', description: 'American female, lyrical' },
  { id: 'af_bella', name: 'Bella', description: 'American female, bright' },
  { id: 'af_jessica', name: 'Jessica', description: 'American female, measured' },
  { id: 'af_kore', name: 'Kore', description: 'American female, clear' },
  { id: 'af_nicole', name: 'Nicole', description: 'American female, soft' },
  { id: 'af_nova', name: 'Nova', description: 'American female, crisp' },
  { id: 'af_river', name: 'River', description: 'American female, calm' },
  { id: 'af_sarah', name: 'Sarah', description: 'American female, friendly' },
  { id: 'af_sky', name: 'Sky', description: 'American female, light' },
  { id: 'am_adam', name: 'Adam', description: 'American male, steady' },
  { id: 'am_echo', name: 'Echo', description: 'American male, resonant' },
  { id: 'am_eric', name: 'Eric', description: 'American male, direct' },
  { id: 'am_fenrir', name: 'Fenrir', description: 'American male, deep' },
  { id: 'am_liam', name: 'Liam', description: 'American male, relaxed' },
  { id: 'am_michael', name: 'Michael', description: 'American male, narrator' },
  { id: 'am_onyx', name: 'Onyx', description: 'American male, rich' },
  { id: 'am_puck', name: 'Puck', description: 'American male, lively' },
  { id: 'am_santa', name: 'Santa', description: 'American male, jovial' },
  { id: 'bf_alice', name: 'Alice', description: 'British female, precise' },
  { id: 'bf_emma', name: 'Emma', description: 'British female, warm' },
  { id: 'bf_isabella', name: 'Isabella', description: 'British female, formal' },
  { id: 'bf_lily', name: 'Lily', description: 'British female, gentle' },
  { id: 'bm_daniel', name: 'Daniel', description: 'British male, measured' },
  { id: 'bm_fable', name: 'Fable', description: 'British male, storyteller' },
  { id: 'bm_george', name: 'George', description: 'British male, classic' },
  { id: 'bm_lewis', name: 'Lewis', description: 'British male, grave' },
]

/** Kokoro's own reference voice, and the best default for long narration. */
export const DEFAULT_KOKORO_VOICE = 'af_heart'
