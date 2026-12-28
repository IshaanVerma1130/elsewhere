import type { Voice } from './types'
import { DEFAULT_PIPER_VOICE } from './piper-voices'

/**
 * Gemini's prebuilt voices. Descriptions are what the UI shows in the
 * selector, so they describe tone rather than restating the name.
 */
export const GEMINI_VOICES: Voice[] = [
  { id: 'Zephyr', name: 'Zephyr', description: 'Bright' },
  { id: 'Puck', name: 'Puck', description: 'Upbeat' },
  { id: 'Charon', name: 'Charon', description: 'Informative' },
  { id: 'Kore', name: 'Kore', description: 'Firm' },
  { id: 'Fenrir', name: 'Fenrir', description: 'Excitable' },
  { id: 'Leda', name: 'Leda', description: 'Youthful' },
  { id: 'Orus', name: 'Orus', description: 'Firm' },
  { id: 'Aoede', name: 'Aoede', description: 'Breezy' },
  { id: 'Callirrhoe', name: 'Callirrhoe', description: 'Easy-going' },
  { id: 'Autonoe', name: 'Autonoe', description: 'Bright' },
  { id: 'Enceladus', name: 'Enceladus', description: 'Breathy' },
  { id: 'Iapetus', name: 'Iapetus', description: 'Clear' },
  { id: 'Umbriel', name: 'Umbriel', description: 'Easy-going' },
  { id: 'Algieba', name: 'Algieba', description: 'Smooth' },
  { id: 'Despina', name: 'Despina', description: 'Smooth' },
  { id: 'Erinome', name: 'Erinome', description: 'Clear' },
  { id: 'Algenib', name: 'Algenib', description: 'Gravelly' },
  { id: 'Rasalgethi', name: 'Rasalgethi', description: 'Informative' },
  { id: 'Laomedeia', name: 'Laomedeia', description: 'Upbeat' },
  { id: 'Achernar', name: 'Achernar', description: 'Soft' },
  { id: 'Alnilam', name: 'Alnilam', description: 'Firm' },
  { id: 'Schedar', name: 'Schedar', description: 'Even' },
  { id: 'Gacrux', name: 'Gacrux', description: 'Mature' },
  { id: 'Pulcherrima', name: 'Pulcherrima', description: 'Forward' },
  { id: 'Achird', name: 'Achird', description: 'Friendly' },
  { id: 'Zubenelgenubi', name: 'Zubenelgenubi', description: 'Casual' },
  { id: 'Vindemiatrix', name: 'Vindemiatrix', description: 'Gentle' },
  { id: 'Sadachbia', name: 'Sadachbia', description: 'Lively' },
  { id: 'Sadaltager', name: 'Sadaltager', description: 'Knowledgeable' },
  { id: 'Sulafat', name: 'Sulafat', description: 'Warm' },
]

export const DEFAULT_GEMINI_VOICE = 'Kore'

/**
 * The default voice for a provider id, as resolved by ttsProviderId().
 *
 * Renditions are keyed (chunkId, providerId, voiceId), so a default voice
 * that does not belong to the selected provider matches no rendition at all:
 * pinning this to DEFAULT_GEMINI_VOICE made every progress read under
 * TTS_PROVIDER=kokoro report "0 of 448" even with every chunk generated,
 * because Kokoro's ids all carry an af_, am_, bf_ or bm_ prefix and can
 * never be 'Kore'.
 *
 * Lives in the voice catalogue rather than lib/adapters, so a server
 * component and a route handler can both import it without pulling
 * lib/adapters/tts/kokoro.ts — and with it kokoro-js — into the server
 * bundle. Both catalogues are plain data.
 */
export function defaultVoiceForProvider(providerId: string): string {
  return providerId === 'kokoro' ? DEFAULT_PIPER_VOICE : DEFAULT_GEMINI_VOICE
}
