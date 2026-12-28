import { describe, it, expect, afterEach, vi } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => { sink.events.push({ ...b, ...e }) },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})

import {
  selectStorageKind,
  selectTtsKind,
  selectNormalizerKind,
  createTtsProvider,
  ttsProviderId,
  createNormalizer,
  MissingApiKeyError,
  BrowserOnlyProviderError,
  getAdapters,
  getFileStorage,
  __resetAdaptersForTest,
} from '../index'

describe('selectStorageKind', () => {
  const R2 = {
    R2_ACCOUNT_ID: 'acct',
    R2_ACCESS_KEY_ID: 'key',
    R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'books',
  }

  it('selects local when LOCAL_STORAGE_DIR is set', () => {
    expect(selectStorageKind({ LOCAL_STORAGE_DIR: './storage' })).toBe('local')
  })

  it('selects r2 when all four R2 variables are set', () => {
    expect(selectStorageKind(R2)).toBe('r2')
  })

  // docker-compose.yml pins LOCAL_STORAGE_DIR inside every production
  // container, so refusing the pair would refuse to boot the day R2 is
  // switched on.
  it('prefers r2 over LOCAL_STORAGE_DIR rather than refusing the pair', () => {
    expect(selectStorageKind({ ...R2, LOCAL_STORAGE_DIR: '/data/storage' })).toBe('r2')
  })

  it('fails when nothing is configured', () => {
    expect(() => selectStorageKind({})).toThrow(/LOCAL_STORAGE_DIR/)
  })

  // A half-filled set is a typo or a lost secret. Falling back to local
  // disk would put a member's audio on the wrong store without a word.
  it('refuses partial R2 configuration, naming what is missing and no values', () => {
    const partial = { ...R2, R2_BUCKET: undefined, LOCAL_STORAGE_DIR: '/data/storage' }
    let message = ''
    try {
      selectStorageKind(partial)
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/R2_BUCKET/)
    expect(message).not.toMatch(/secret|acct/)
  })

  // Only `eu` exists; a typo like "EU-west" would otherwise fall through to
  // the default host and fail every request with an unhelpful error.
  it('refuses an unknown R2_JURISDICTION, naming the variable and no secrets', () => {
    let message = ''
    try {
      selectStorageKind({ ...R2, R2_JURISDICTION: 'fedramp' })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/R2_JURISDICTION/)
    expect(message).not.toMatch(/secret|acct|key/)
  })
})

// AUDIO_STORAGE used to pick a deployment-wide backend, including a
// "browser" mode where the server kept no audio at all. Retired: every
// deployment now stores files under LOCAL_STORAGE_DIR (or R2), and
// each BOOK decides where its own audio lives (lib/storage/home.ts).
// AUDIO_STORAGE=browser is kept as a deprecated no-op rather than a throw,
// because the owner's already-running dev server sets it and breaking that
// server at boot buys no safety nothing else here doesn't already provide.
describe('retired AUDIO_STORAGE', () => {
  const OLD = { ...process.env }
  afterEach(() => {
    process.env = { ...OLD }
    __resetAdaptersForTest()
  })

  it('accepts AUDIO_STORAGE=browser as a no-op, warning once rather than throwing', () => {
    sink.events.length = 0
    expect(selectStorageKind({ AUDIO_STORAGE: 'browser', LOCAL_STORAGE_DIR: './storage' })).toBe('local')
    const warned = sink.events.filter((e) => e.event === 'config.audio_storage.deprecated')
    expect(warned).toHaveLength(1)
    expect(warned[0].level).toBe('warn')
  })

  it('rejects any other AUDIO_STORAGE value, naming LOCAL_STORAGE_DIR', () => {
    expect(() => selectStorageKind({ AUDIO_STORAGE: 'supabase-legacy' })).toThrow(/LOCAL_STORAGE_DIR/)
    expect(() => selectStorageKind({ AUDIO_STORAGE: 'supabase-legacy' })).toThrow(/retired/)
  })

  // Pins "getAdapters().storage becomes getFileStorage()" - a caller that
  // reserved cloud storage via getFileStorage() and one that reads a
  // rendition via getAdapters().storage must be talking to the same files.
  it('getAdapters().storage is the same instance as getFileStorage()', () => {
    __resetAdaptersForTest()
    delete process.env.AUDIO_STORAGE
    process.env.LOCAL_STORAGE_DIR = './storage'
    expect(getAdapters().storage).toBe(getFileStorage())
  })
})

describe('selectTtsKind', () => {
  it('defaults to gemini', () => {
    expect(selectTtsKind({})).toBe('gemini')
  })

  it('honours an explicit choice', () => {
    expect(selectTtsKind({ TTS_PROVIDER: 'mock' })).toBe('mock')
    expect(selectTtsKind({ TTS_PROVIDER: 'gemini' })).toBe('gemini')
  })

  it('rejects an unknown provider by name', () => {
    expect(() => selectTtsKind({ TTS_PROVIDER: 'espeak' })).toThrow(/espeak/)
    expect(() => selectTtsKind({ TTS_PROVIDER: 'espeak' })).toThrow(/TTS_PROVIDER/)
  })
})

describe('selectNormalizerKind', () => {
  it('defaults to rules, which needs no API key', () => {
    expect(selectNormalizerKind({})).toBe('rules')
  })

  it('honours an explicit choice', () => {
    expect(selectNormalizerKind({ NORMALIZER_PROVIDER: 'gemini' })).toBe('gemini')
  })

  it('rejects an unknown normalizer by name', () => {
    expect(() => selectNormalizerKind({ NORMALIZER_PROVIDER: 'llama' })).toThrow(
      /NORMALIZER_PROVIDER/,
    )
  })
})

// Pins finding 6 of the whole-phase review: reading progress and serving an
// already-cached rendition need only the provider's ID - the constant
// 'gemini' - but both called createTtsProvider to get it, which throws
// without an API key. A user who cleared their key got a 400 on progress.
describe('ttsProviderId', () => {
  it('resolves the id without an API key', () => {
    expect(ttsProviderId({})).toBe('gemini')
    expect(ttsProviderId({ TTS_PROVIDER: 'mock' })).toBe('mock')
  })

  it('agrees with the id the constructed provider actually reports', () => {
    expect(ttsProviderId({ TTS_PROVIDER: 'mock' })).toBe(
      createTtsProvider(null, { TTS_PROVIDER: 'mock' }).id,
    )
    expect(ttsProviderId({ TTS_PROVIDER: 'gemini' })).toBe(
      createTtsProvider('test-key', { TTS_PROVIDER: 'gemini' }).id,
    )
  })

  it('rejects an unknown provider the same way selectTtsKind does', () => {
    expect(() => ttsProviderId({ TTS_PROVIDER: 'espeak' })).toThrow(/TTS_PROVIDER/)
  })
})

describe('createTtsProvider', () => {
  it('builds the mock provider without a key', () => {
    expect(createTtsProvider(null, { TTS_PROVIDER: 'mock' }).id).toBe('mock')
  })

  it('builds the Gemini provider with a key', () => {
    expect(createTtsProvider('key', { TTS_PROVIDER: 'gemini' }).id).toBe('gemini')
  })

  it('fails with an actionable message when Gemini has no key', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'gemini' })).toThrow(
      /GEMINI_API_KEY|settings/i,
    )
  })

  it('selects the mock provider without throwing when no key is configured', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'mock' })).not.toThrow()
  })

  it('throws MissingApiKeyError specifically (not a plain Error) when Gemini has no key', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'gemini' })).toThrow(
      MissingApiKeyError,
    )
    try {
      createTtsProvider(null, { TTS_PROVIDER: 'gemini' })
      expect.unreachable('createTtsProvider should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(MissingApiKeyError)
      expect(err).toBeInstanceOf(Error)
    }
  })
})

describe('createNormalizer', () => {
  it('builds the rules normalizer without a key', () => {
    expect(createNormalizer(null, {}).id).toBe('rules')
  })

  it('falls back to rules when gemini is selected without a key', () => {
    expect(createNormalizer(null, { NORMALIZER_PROVIDER: 'gemini' }).id).toBe('rules')
  })

  it('does not throw when gemini is selected without a key (graceful degrade)', () => {
    expect(() => createNormalizer(null, { NORMALIZER_PROVIDER: 'gemini' })).not.toThrow()
  })

  it('builds the Gemini normalizer with a key', () => {
    expect(createNormalizer('key', { NORMALIZER_PROVIDER: 'gemini' }).id).toBe('gemini')
  })
})

describe('kokoro selection', () => {
  it('selects kokoro when asked', () => {
    expect(selectTtsKind({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('names kokoro as the provider id, so renditions key on it', () => {
    expect(ttsProviderId({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('returns the real kind rather than collapsing everything into gemini', () => {
    expect(ttsProviderId({ TTS_PROVIDER: 'mock' })).toBe('mock')
    expect(ttsProviderId({ TTS_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' })).toBe('gemini')
    expect(ttsProviderId({ TTS_PROVIDER: 'kokoro' })).toBe('kokoro')
  })

  it('never demands an API key for kokoro', () => {
    expect(() => selectTtsKind({ TTS_PROVIDER: 'kokoro', GEMINI_API_KEY: '' })).not.toThrow()
  })

  it('refuses to build kokoro on the server, naming where it runs', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'kokoro' })).toThrow(/browser/i)
  })

  it('does not silently downgrade kokoro to a key-spending provider', () => {
    expect(() => createTtsProvider('a-key', { TTS_PROVIDER: 'kokoro' })).toThrow(/browser/i)
  })

  it('still selects gemini by default', () => {
    expect(selectTtsKind({})).toBe('gemini')
  })

  // Pins finding 3 of the final whole-phase review: this was a plain Error,
  // so the synthesize route — the only place that resolves a rendition URL —
  // could not tell it from a server fault and answered an opaque 500, making
  // already-generated Kokoro audio unreachable. Classifying by message text
  // is banned here, so the branch needs a real type.
  it('throws a typed BrowserOnlyProviderError for kokoro', () => {
    expect(() => createTtsProvider(null, { TTS_PROVIDER: 'kokoro' })).toThrow(
      BrowserOnlyProviderError,
    )
    expect(() => createTtsProvider('a-key', { TTS_PROVIDER: 'kokoro' })).toThrow(
      BrowserOnlyProviderError,
    )
  })

  it('makes that error a real Error, so generic handlers still work', () => {
    let caught: unknown
    try {
      createTtsProvider(null, { TTS_PROVIDER: 'kokoro' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(BrowserOnlyProviderError)
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).name).toBe('BrowserOnlyProviderError')
    // A missing key is a different situation and must not be conflated.
    expect(caught).not.toBeInstanceOf(MissingApiKeyError)
  })
})
