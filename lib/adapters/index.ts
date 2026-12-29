import { LocalAudioStorage } from './storage/local'
import type { AudioStorage } from './storage/types'
import { renditionProviderId } from './tts/engines'

/** 'kokoro' is the name renditions are stored under for voices that run in the browser. 'mock' is for tests. */
export type TtsKind = 'kokoro' | 'mock'

// A plain string-keyed env bag rather than NodeJS.ProcessEnv itself, because
// Next's type augmentation makes `NODE_ENV` required there, which plain
// object literals in tests don't satisfy.
type Env = Record<string, string | undefined>

let fileStorage: AudioStorage | null = null

/** Test-only: getFileStorage memoizes, and env changes must be able to take effect. */
export function __resetAdaptersForTest(): void {
  fileStorage = null
}

/** Where files the server keeps live: book images, and audio a reader chose to keep on the server. */
export function getFileStorage(): AudioStorage {
  if (fileStorage) return fileStorage
  const dir = process.env.LOCAL_STORAGE_DIR
  if (!dir) throw new Error('No storage configured. Set LOCAL_STORAGE_DIR to a directory the server can write to.')
  fileStorage = new LocalAudioStorage(dir)
  return fileStorage
}

export function getAdapters(): { storage: AudioStorage } {
  return { storage: getFileStorage() }
}

export function selectTtsKind(env: Env): TtsKind {
  const requested = env.TTS_PROVIDER
  if (!requested) return 'kokoro'
  if (requested === 'kokoro' || requested === 'mock') return requested
  throw new Error(`Unknown TTS_PROVIDER "${requested}". Supported values are "kokoro" and "mock".`)
}

/** The provider id a rendition is keyed by: the browser has several engines, and the voice says which one made the audio. */
export function ttsProviderId(env: Env = process.env, voiceId?: string | null): string {
  return renditionProviderId(selectTtsKind(env), voiceId)
}
