import type { Voice } from './types'
import { PIPER_VOICES } from './piper-voices'
import { SUPERTONIC_VOICES } from './supertonic-voices'

/**
 * A voice from either catalogue, by id: Piper's or Supertonic's. Undefined for
 * an id neither offers (a retired Piper voice included), so a caller can fall
 * back to plain words rather than naming nothing.
 */
export function findCatalogueVoice(voiceId: string | undefined): Voice | undefined {
  if (!voiceId) return undefined
  return PIPER_VOICES.find((v) => v.id === voiceId) ?? SUPERTONIC_VOICES.find((v) => v.id === voiceId)
}

/**
 * The voice counts the product states to the public, from the catalogue
 * itself, so a voice added or dropped cannot leave a page saying the old
 * number. Copy that cannot take a parameter (a long FAQ answer) holds the
 * figures as text instead, and catalogue.test.ts fails when they drift.
 */
export const ENGLISH_PIPER_VOICES = PIPER_VOICES.filter((v) => v.family === 'en')

/** Every voice a reader can generate in: Piper's, on the processor, and Supertonic's, on the graphics card. */
export const VOICE_COUNT = PIPER_VOICES.length + SUPERTONIC_VOICES.length

/** The English ones: Piper's English voices and all of Supertonic's. */
export const ENGLISH_VOICE_COUNT = ENGLISH_PIPER_VOICES.length + SUPERTONIC_VOICES.length

/** Languages with at least one voice: English counts. */
export const LANGUAGE_COUNT = new Set(PIPER_VOICES.map((v) => v.family)).size
