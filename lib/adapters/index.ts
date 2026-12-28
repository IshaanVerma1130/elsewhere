import { LocalAudioStorage } from './storage/local'
import { R2AudioStorage, type R2Config } from './storage/r2'
import type { AudioStorage } from './storage/types'
import { MockTtsProvider } from './tts/mock'
import { GeminiTtsProvider } from './tts/gemini'
import type { TtsProvider } from './tts/types'
import { RulesNormalizer } from './normalizer/rules'
import { GeminiNormalizer } from './normalizer/gemini'
import type { TextNormalizer } from './normalizer/types'
import { getLogger } from '@/lib/log'
import { renditionProviderId } from './tts/engines'

export type StorageKind = 'local' | 'r2'
export type TtsKind = 'gemini' | 'kokoro' | 'mock'
export type NormalizerKind = 'gemini' | 'rules'

// Thrown by createTtsProvider when no Gemini key is available (neither a
// stored per-user key nor a server-wide GEMINI_API_KEY). Callers match this
// with `instanceof` so it can be reported to the client as a 400 ("add your
// own key") rather than falling into the generic 500 branch, which would
// otherwise make the single most common new-user state look like a server
// outage. Deliberately does NOT apply to createNormalizer: a missing key
// there degrades gracefully to the rules normalizer instead of failing.
export class MissingApiKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MissingApiKeyError'
  }
}

// Thrown by createTtsProvider when the configured provider does its
// synthesis in the browser and therefore has no server-side implementation
// at all. Typed for the same reason MissingApiKeyError is: the synthesize
// route must be able to tell this apart from a genuine server fault with
// `instanceof` and answer 400 with something actionable, rather than
// letting it fall into the generic 500 branch and look like an outage.
// Classifying by matching the message text is banned in this project.
export class BrowserOnlyProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrowserOnlyProviderError'
  }
}

// A plain string-keyed env bag rather than NodeJS.ProcessEnv itself, because
// Next.js's ambient type augmentation (next/types/global.d.ts) makes `NODE_ENV`
// a required field on NodeJS.ProcessEnv, which plain test object literals like
// `{ LOCAL_STORAGE_DIR: './storage' }` don't satisfy. `process.env` still
// satisfies this type structurally, so callers are unaffected.
type StorageEnv = Record<string, string | undefined>

const R2_VARS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const

/**
 * The R2 settings when all four variables are set (R2_JURISDICTION is an
 * optional extra and not part of that rule), null when none are, and
 * a thrown error when only some are - a half-filled set is a typo or a lost
 * secret, and falling back to local disk would quietly put a member's audio
 * on the wrong store. Names the missing variables, never a value.
 */
export function r2ConfigFromEnv(env: StorageEnv): R2Config | null {
  // Checked before anything else, so a typo is refused whether or not the
  // other four are set. Names only the variable, never its secret siblings.
  const jurisdiction = env.R2_JURISDICTION
  if (jurisdiction && jurisdiction !== 'eu') {
    throw new Error(`R2_JURISDICTION must be empty or "eu", got "${jurisdiction}".`)
  }
  const missing = R2_VARS.filter((name) => !env[name])
  if (missing.length === R2_VARS.length) return null
  if (missing.length > 0) {
    throw new Error(
      `R2 storage is partially configured; missing ${missing.join(', ')}. ` +
        `Set all of ${R2_VARS.join(', ')}, or none of them.`,
    )
  }
  return {
    accountId: env.R2_ACCOUNT_ID!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    bucket: env.R2_BUCKET!,
    ...(jurisdiction ? { jurisdiction: 'eu' as const } : {}),
  }
}

export function selectStorageKind(env: StorageEnv): StorageKind {
  const requested = env.AUDIO_STORAGE

  // AUDIO_STORAGE used to choose a deployment-wide backend; now every
  // deployment stores files under LOCAL_STORAGE_DIR (or R2) and each
  // BOOK decides where its own audio lives (lib/storage/home.ts). "browser"
  // is accepted as a deprecated no-op - a warn, not a throw - because the
  // owner's already-running dev server sets it, and breaking that server at
  // boot would buy no safety nothing else here doesn't already provide. Any
  // other value is a typo or a stale deployment config, not something to
  // ignore silently.
  if (requested === 'browser') {
    getLogger().log({ level: 'warn', event: 'config.audio_storage.deprecated' })
  } else if (requested !== undefined) {
    throw new Error(
      'AUDIO_STORAGE is retired: every deployment stores files under LOCAL_STORAGE_DIR ' +
        '(or R2), and each book chooses where its audio lives.',
    )
  }

  // R2 wins over LOCAL_STORAGE_DIR rather than excluding it: docker-compose.yml
  // pins LOCAL_STORAGE_DIR inside the container whatever .env says, so every
  // production container has it set. Refusing the pair would refuse to boot
  // the day R2 is switched on. Local disk still holds the old files then, and
  // the copy script (scripts/copy-storage-to-r2.mts) is what moves them.
  if (r2ConfigFromEnv(env)) return 'r2'
  if (env.LOCAL_STORAGE_DIR) return 'local'

  throw new Error(
    'No storage backend configured. Set LOCAL_STORAGE_DIR for filesystem storage, ' +
      'or R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET for Cloudflare R2.',
  )
}

let cached: { storage: AudioStorage } | null = null

/** Test-only: getAdapters memoizes, and env changes must be able to take effect. */
export function __resetAdaptersForTest(): void {
  cached = null
  fileStorage = null
}

/**
 * Every deployment now keeps files on the server (book images always did;
 * cloud audio does too) - which book's audio actually lands here is decided
 * per book, not per deployment, so this no longer has a null case. tsc
 * lists every call site that used to branch on `storage === null`.
 */
export function getAdapters(): { storage: AudioStorage } {
  if (cached) return cached

  cached = { storage: getFileStorage() }
  return cached
}

let fileStorage: AudioStorage | null = null

/**
 * Where files the server must keep live: book images, and cloud audio.
 * getAdapters().storage is this same instance now that every deployment
 * keeps files on the server - the two used to differ only in browser-audio
 * mode, which is retired.
 */
export function getFileStorage(): AudioStorage {
  if (fileStorage) return fileStorage
  const kind = selectStorageKind(process.env)
  if (kind === 'r2') {
    fileStorage = new R2AudioStorage(r2ConfigFromEnv(process.env)!)
  } else {
    // selectStorageKind returned 'local', so the directory is set.
    fileStorage = new LocalAudioStorage(process.env.LOCAL_STORAGE_DIR!)
  }
  // Once per process: which store a deployment is on is the first thing to
  // know when audio goes missing. The kind only - never a key or a bucket.
  getLogger().log({ level: 'info', event: 'storage.backend', kind })
  return fileStorage
}

// TTS providers and normalizers take a per-request API key (resolved per
// user via resolveGeminiKey in lib/keys.ts), so unlike storage they are
// never memoized on the module - each request builds its own instance.

export function selectTtsKind(env: StorageEnv): TtsKind {
  const requested = env.TTS_PROVIDER
  if (!requested) return 'gemini'
  if (requested === 'gemini' || requested === 'kokoro' || requested === 'mock') return requested
  throw new Error(
    `Unknown TTS_PROVIDER "${requested}". Supported values are "gemini", "kokoro" and "mock".`,
  )
}

export function selectNormalizerKind(env: StorageEnv): NormalizerKind {
  const requested = env.NORMALIZER_PROVIDER
  if (!requested) return 'rules'
  if (requested === 'gemini' || requested === 'rules') return requested
  throw new Error(
    `Unknown NORMALIZER_PROVIDER "${requested}". Supported values are "gemini" and "rules".`,
  )
}

/**
 * The id the selected TTS provider WILL have, resolved from configuration
 * alone. createTtsProvider needs an API key and throws MissingApiKeyError
 * without one, so callers that only need the id — reading progress, or
 * looking up an already-cached rendition — used to fail for a user who had
 * not added a key yet, even though neither operation makes an API call.
 */
export function ttsProviderId(env: StorageEnv = process.env, voiceId?: string | null): string {
  // A browser deployment has two engines; the voice says which made the
  // audio, so renditions are keyed by it (see renditionProviderId).
  return renditionProviderId(selectTtsKind(env), voiceId)
}

export function createTtsProvider(
  apiKey: string | null,
  env: StorageEnv = process.env,
): TtsProvider {
  const kind = selectTtsKind(env)
  if (kind === 'mock') return new MockTtsProvider()
  if (kind === 'kokoro') {
    throw new BrowserOnlyProviderError(
      'The Kokoro provider runs in the browser, not on the server. ' +
        'The browser synthesizes and uploads its audio to /api/chunks/[id]/rendition.',
    )
  }
  if (!apiKey) {
    throw new MissingApiKeyError(
      'No Gemini API key available. Set GEMINI_API_KEY, or add your own key in settings.',
    )
  }
  return new GeminiTtsProvider({ apiKey })
}

export function createNormalizer(
  apiKey: string | null,
  env: StorageEnv = process.env,
  chunkId?: string,
): TextNormalizer {
  const kind = selectNormalizerKind(env)
  // Rules is a real substitute, so a missing key degrades instead of failing.
  if (kind === 'gemini' && apiKey) {
    return new GeminiNormalizer({ apiKey })
  }
  if (kind === 'gemini' && !apiKey) {
    getLogger().log({ level: 'warn', event: 'normalize.fallback', chunkId })
  }
  return new RulesNormalizer()
}
