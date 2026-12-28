import type { Voice } from './types'
import { KOKORO_VOICES } from './kokoro-voices'
import { KOKORO_MODEL_SIZE_LABEL } from './kokoro-backend'
import { PIPER_VOICES, RETIRED_PIPER_VOICES, isPiperVoice, piperVoicesInLanguage } from './piper-voices'
import { SUPERTONIC_MODEL_MB, SUPERTONIC_MODEL_SIZE_LABEL, SUPERTONIC_VOICES, isSupertonicVoice } from './supertonic-voices'

/**
 * Which in-browser engine speaks a voice. Plain data, so server routes can
 * import it without pulling kokoro-js or onnxruntime into their bundle.
 * Piper ids (`en_US-ljspeech-medium`), Supertonic ids (`supertonic-m1`) and
 * Kokoro ids (`af_heart`) cannot collide.
 */
export type LocalEngine = 'kokoro' | 'piper' | 'supertonic'

export function engineForVoice(voiceId: string): LocalEngine {
  if (isSupertonicVoice(voiceId)) return 'supertonic'
  return isPiperVoice(voiceId) ? 'piper' : 'kokoro'
}

/**
 * Where a voice's audio is generated, for the mark beside its name in the
 * picker: Supertonic runs on the GPU through WebGPU, Piper (and Kokoro, when
 * it returns) on the processor.
 */
export type Compute = 'cpu' | 'gpu'

export function voiceCompute(voiceId: string): Compute {
  return engineForVoice(voiceId) === 'supertonic' ? 'gpu' : 'cpu'
}

/**
 * The provider id a rendition is keyed by. A browser deployment
 * (TTS_PROVIDER=kokoro) has two engines, and the voice says which one made
 * the audio; any other deployment is its own single provider. Kokoro
 * renditions made before Piper existed keep their 'kokoro' key, because
 * every Kokoro voice still maps there.
 */
export function renditionProviderId(deploymentId: string, voiceId: string | null | undefined): string {
  if (deploymentId !== 'kokoro' || !voiceId) return deploymentId
  return engineForVoice(voiceId)
}

/**
 * Whether a voice reads English, which is what decides whether the narration
 * rules may reword its text. A Piper id starts with its locale (`de_DE-...`);
 * Supertonic is only ever asked for English, Kokoro's voices are all English,
 * and a Gemini voice follows the text, so those count as English.
 */
export function speaksEnglish(voiceId: string): boolean {
  return !isPiperVoice(voiceId) || voiceId.startsWith('en_')
}

/**
 * The voices a browser deployment offers: Piper, and Supertonic's ten on the
 * GPU. Kokoro made a reader
 * wait about 40 seconds for the first audio even on the processor's best
 * path, so it is parked as future server-side Premium voices
 * (docs/superpowers/plans/2026-10-13-premium-voices-parked.md). Its code,
 * routing and preview clips stay, so it can come back without a rewrite.
 */
export const BROWSER_VOICES: Voice[] = [...PIPER_VOICES, ...SUPERTONIC_VOICES]

/**
 * The picker's list for a book whose saved voice is `voiceId`, written in
 * `language` (`de`, `pt`) when the book's text has been recognised as one:
 * only that language's Piper voices are offered, because a German book read by an
 * English voice is not a choice anyone wants. A language with no voice, or
 * no language at all, lists every voice.
 *
 * A voice the book already has audio in is kept in the list whatever it is,
 * so an update never strands audio a reader already made (it plays; Generate
 * refuses a Kokoro or retired voice, see localGenerateBlock). A Kokoro or
 * retired voice is marked listen only; a voice of another language is just
 * the book's own, and stays as it is.
 */
export function voicesForBook(voiceId: string | null | undefined, language?: string | null): Voice[] {
  const inLanguage = language ? piperVoicesInLanguage(language) : []
  // Supertonic's ten voices speak English (the catalogue offers no other language
  // of theirs yet), so they are listed for English, for a language no Piper
  // voice covers, and when the language is unknown.
  const english = !language || language === 'en' || inLanguage.length === 0
  const offered = [...(inLanguage.length > 0 ? inLanguage : PIPER_VOICES), ...(english ? SUPERTONIC_VOICES : [])]
  const retired = RETIRED_PIPER_VOICES.find((v) => v.id === voiceId)
  if (retired) return [retired, ...offered]
  const kokoro = voiceId && engineForVoice(voiceId) === 'kokoro' ? KOKORO_VOICES.find((v) => v.id === voiceId) : undefined
  if (kokoro) return [{ ...kokoro, description: `${kokoro.description} · listen only` }, ...offered]
  const own = [...PIPER_VOICES, ...SUPERTONIC_VOICES].find((v) => v.id === voiceId)
  return own && !offered.includes(own) ? [own, ...offered] : offered
}

/** What a voice's model costs this device, for the capability verdict. */
export function voiceModelCost(voiceId: string): { engine: LocalEngine; sizeMb: number } {
  if (isSupertonicVoice(voiceId)) return { engine: 'supertonic', sizeMb: SUPERTONIC_MODEL_MB }
  const piper = [...PIPER_VOICES, ...RETIRED_PIPER_VOICES].find((v) => v.id === voiceId)
  return piper ? { engine: 'piper', sizeMb: piper.sizeMb } : { engine: 'kokoro', sizeMb: 305 }
}

/** The download a voice costs on first use. Kokoro and Supertonic are one model for all their voices; Piper is one per voice. */
export function voiceDownloadLabel(voiceId: string): string {
  if (isSupertonicVoice(voiceId)) return SUPERTONIC_MODEL_SIZE_LABEL
  const piper = [...PIPER_VOICES, ...RETIRED_PIPER_VOICES].find((v) => v.id === voiceId)
  return piper ? `${piper.sizeMb}MB` : KOKORO_MODEL_SIZE_LABEL
}
