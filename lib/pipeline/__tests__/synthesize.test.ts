import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { inArray, eq } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MockTtsProvider } from '@/lib/adapters/tts/mock'
import { RulesNormalizer } from '@/lib/adapters/normalizer/rules'
import { toRawRange } from '@/lib/adapters/normalizer/mapped-text'
import { LocalAudioStorage } from '@/lib/adapters/storage/local'
import { QuotaExhaustedError, type TtsProvider } from '@/lib/adapters/tts/types'
import type { TextNormalizer } from '@/lib/adapters/normalizer/types'
import type { AudioStorage } from '@/lib/adapters/storage/types'
import { NotFoundError } from '../ingest'
import * as prepare from '@/lib/pipeline/synthesize'
import * as adapters from '@/lib/adapters'
import { encodeMp3 } from '@/lib/audio/mp3'

/** Real MP3 bytes, so assertMp3 is exercised rather than bypassed. */
function mp3Fixture(): Uint8Array {
  return encodeMp3(new Int16Array(24000), 24000)
}

/** A complete AudioStorage whose put always throws. */
function failingStorage(error: Error): AudioStorage {
  return {
    put: async () => {
      throw error
    },
    get: async () => {
      throw new Error('not implemented')
    },
    delete: async () => {},
    exists: async () => false,
    url: async (key: string) => key,
    size: async () => null,
    read: () => new ReadableStream(),
    list: async () => [],
  }
}

const TEST_DB = process.env.DATABASE_URL_TEST

/**
 * A complete TtsProvider whose synthesize always throws. Built as a literal
 * rather than `{ ...new MockTtsProvider(), synthesize }` because spreading a
 * class instance drops prototype methods — `voices` would vanish and the
 * object would no longer satisfy TtsProvider.
 */
function failingProvider(error: Error): TtsProvider {
  return {
    id: 'mock',
    runsIn: 'both',
    canPersist: true,
    limits: { maxChars: 5000, rpm: null },
    voices: async () => [],
    synthesize: async () => {
      throw error
    },
  }
}

describe.skipIf(!TEST_DB)('synthesizeChunk', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('../ingest')
  let synth: typeof import('../synthesize')
  let quota: typeof import('@/lib/storage/quota')
  let getFileStorage: typeof import('@/lib/adapters').getFileStorage
  let root: string
  let deps: import('../synthesize').SynthesizeDeps
  let storage: AudioStorage
  let userId: string
  let otherUserId: string
  let bookId: string
  let chunkId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures — this test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts). Books, chapters,
  // chunks and audio renditions all cascade from `users` via ON DELETE
  // CASCADE (lib/db/schema.ts), so deleting the tracked user ids is enough.
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('../ingest')
    synth = await import('../synthesize')
    quota = await import('@/lib/storage/quota')
    ;({ getFileStorage } = await import('@/lib/adapters'))
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /**
   * Creates a book/chapter/chunk owned by the current `userId`, containing
   * `rawText`. Shared by every test in this file that just needs one chunk
   * to work with, so each test that wants its own isolated chunk (rather
   * than the default one set up in beforeEach) can get one without
   * repeating the create/finalize/fetch dance.
   */
  async function seedChunk(rawText: string): Promise<{ chunkId: string; bookId: string }> {
    const { id: newBookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, newBookId, [{ index: 0, title: 'One', text: rawText }])
    await ingest.finalizeBook(userId, newBookId)
    const content = await ingest.getBookWithContent(userId, newBookId)
    return { chunkId: content!.chunks[0].id, bookId: newBookId }
  }

  /** Sets a book's home directly, the way the schema records it. */
  async function setHome(
    id: string,
    opts: { home: 'cloud' | 'device'; deviceId?: string | null },
  ): Promise<void> {
    await db
      .update(schema.books)
      .set({ audioHome: opts.home, audioDeviceId: opts.deviceId ?? null })
      .where(eq(schema.books.id, id))
  }

  /**
   * A live generate-to-cloud reservation for `bookId`, held by `deviceId`.
   * Comfortably larger than anything mp3Fixture() produces, so the tests
   * below are about storeRendition's home/reservation checks, not about
   * this reservation's own size math.
   */
  async function reserveCloud(id: string, deviceId = 'laptop'): Promise<void> {
    await quota.reserve(userId, id, { kind: 'generate-to-cloud', bytes: 1_000_000, deviceId })
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'synth-'))
    storage = new LocalAudioStorage(root)
    deps = {
      tts: new MockTtsProvider(),
      normalizer: new RulesNormalizer(),
      storage,
    }
    createdUserIds = []
    userId = await createTestUser()
    otherUserId = await createTestUser()
    ;({ chunkId, bookId } = await seedChunk('Dr. Smith paid $5 for Ch. II. It was worth it.'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  it('synthesizes a chunk and records a rendition', async () => {
    const result = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(result.cached).toBe(false)
    expect(result.durationMs).toBeGreaterThan(0)

    const [rendition] = await db.select().from(schema.audioRenditions)
    expect(rendition.providerId).toBe('mock')
    expect(rendition.voiceId).toBe('test')
    expect(rendition.storageKey).not.toBeNull()
    expect(await deps.storage.exists(rendition.storageKey!)).toBe(true)
  })

  it('stores real MP3 bytes', async () => {
    const result = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(result.cached).toBe(false)
    const [rendition] = await db.select().from(schema.audioRenditions)
    const bytes = await deps.storage.get(rendition.storageKey!)
    expect(bytes.length).toBeGreaterThan(0)
    expect(bytes[0]).toBe(0xff) // MPEG frame sync
  })

  it('persists normalized text and marks the chunk ready', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const content = await ingest.getBookWithContent(userId, bookId)
    const chunk = content!.chunks[0]
    expect(chunk.normalizedText).toContain('Doctor Smith')
    expect(chunk.normalizedText).toContain('five dollars')
    expect(chunk.status).toBe('ready')
  })

  // The other half of finding 4: the column is only useful if it is actually
  // written alongside the text it describes. Verified this test fails
  // (normalizerId is null) when the normalizerId field is dropped from the
  // normalized-text UPDATE in synthesize.ts.
  it('stamps the stored normalized text with the normalizer that produced it', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const [row] = await db
      .select()
      .from(schema.chunks)
      .where(eq(schema.chunks.id, chunkId))
    expect(row.normalizedText).toBeTruthy()
    expect(row.normalizerId).toBe('rules')
  })

  it('does not persist or stamp a degraded normalization', async () => {
    // The whole point of normalizer_id is to make degraded rows findable and
    // re-runnable. Writing the raw fallback text under `normalizerId:
    // 'gemini'` put the lie in the column built to catch it - and because
    // both call sites skip normalization once the column is non-null, a
    // five-minute outage un-normalized every chunk it touched permanently.
    const failing: TextNormalizer = {
      id: 'gemini',
      normalize: async (text) => ({ text, degraded: true }),
    }
    const { chunkId } = await seedChunk('Dr. Smith paid $5.')
    await synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, normalizer: failing })

    const [row] = await db
      .select({ normalizedText: schema.chunks.normalizedText, normalizerId: schema.chunks.normalizerId })
      .from(schema.chunks)
      .where(eq(schema.chunks.id, chunkId))

    // Left null on both counts, so the next run tries again instead of
    // inheriting a failure that looks like a success.
    expect(row.normalizedText).toBeNull()
    expect(row.normalizerId).toBeNull()
  })

  it('persists and stamps a successful normalization', async () => {
    const working: TextNormalizer = {
      id: 'gemini',
      normalize: async (text) => ({ text: `${text} (llm)`, degraded: false }),
    }
    const { chunkId } = await seedChunk('Dr. Smith paid $5.')
    await synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, normalizer: working })

    const [row] = await db
      .select({ normalizedText: schema.chunks.normalizedText, normalizerId: schema.chunks.normalizerId })
      .from(schema.chunks)
      .where(eq(schema.chunks.id, chunkId))

    expect(row.normalizedText).toContain('(llm)')
    expect(row.normalizerId).toBe('gemini')
  })

  it('distinguishes text produced by a different normalizer', async () => {
    const other: TextNormalizer = {
      id: 'gemini',
      normalize: async (text) => ({ text: `${text} (llm)`, degraded: false }),
    }
    await synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, normalizer: other })
    const [row] = await db
      .select()
      .from(schema.chunks)
      .where(eq(schema.chunks.id, chunkId))
    expect(row.normalizerId).toBe('gemini')
  })

  it('returns the cached rendition on a second call without re-synthesizing', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const second = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(second.cached).toBe(true)
    const rows = await db.select().from(schema.audioRenditions)
    expect(rows).toHaveLength(1)
  })

  it('keeps separate renditions per voice and reuses normalized text', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const before = (await ingest.getBookWithContent(userId, bookId))!.chunks[0].normalizedText
    await synth.synthesizeChunk(userId, chunkId, 'test-alt', deps)

    const rows = await db.select().from(schema.audioRenditions)
    expect(rows).toHaveLength(2)
    const after = (await ingest.getBookWithContent(userId, bookId))!.chunks[0].normalizedText
    expect(after).toBe(before)
  })

  it('parks the book as quota_exhausted rather than failing the chunk', async () => {
    const exhausted = failingProvider(new QuotaExhaustedError())
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, tts: exhausted }),
    ).rejects.toThrow(QuotaExhaustedError)

    const books = await ingest.listBooks(userId)
    expect(books[0].status).toBe('quota_exhausted')
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).not.toBe('failed')
  })

  // Pins finding 1 of the whole-phase review: 'quota_exhausted' is
  // documented as a RESUMABLE state, but books.status had exactly one
  // writer (the park above), so a book parked at chunk 200 kept reporting
  // 'quota_exhausted' forever even after every chunk finished the next day.
  // Verified this test fails (status stays 'quota_exhausted') when the
  // unparkBook call on the success path in synthesize.ts is removed.
  it('un-parks a quota_exhausted book once a chunk synthesizes successfully', async () => {
    const exhausted = failingProvider(new QuotaExhaustedError())
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, tts: exhausted }),
    ).rejects.toThrow(QuotaExhaustedError)
    expect((await ingest.listBooks(userId))[0].status).toBe('quota_exhausted')

    await synth.synthesizeChunk(userId, chunkId, 'test', deps)

    expect((await ingest.listBooks(userId))[0].status).toBe('ready')
  })

  // The un-park must be narrow: a book in any other status keeps it.
  it('leaves a book in any other status untouched on success', async () => {
    await db
      .update(schema.books)
      .set({ status: 'parsing' })
      .where(eq(schema.books.id, bookId))

    await synth.synthesizeChunk(userId, chunkId, 'test', deps)

    expect((await ingest.listBooks(userId))[0].status).toBe('parsing')
  })

  it('marks the chunk failed and counts the attempt on a provider error', async () => {
    const broken = failingProvider(new Error('provider exploded'))
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, tts: broken }),
    ).rejects.toThrow(/exploded/)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).toBe('failed')
    expect(content!.chunks[0].attempts).toBe(1)
    expect(content!.chunks[0].errorMessage).toContain('exploded')
  })

  // Backs finding 6 at the data layer: the route serves this without ever
  // constructing a TTS provider, so a user with no API key can still replay
  // audio that already exists. Verified by the route test in
  // app/api/__tests__/synthesize-route.test.ts.
  it('serves a cached rendition without a provider, and null when there is none', async () => {
    expect(await synth.cachedRendition(userId, chunkId, 'mock', 'test')).toBeNull()

    await synth.synthesizeChunk(userId, chunkId, 'test', deps)

    const cached = await synth.cachedRendition(userId, chunkId, 'mock', 'test')
    expect(cached).toMatchObject({ cached: true })
    expect(cached!.durationMs).toBeGreaterThan(0)
    // Still per-voice, and still null for a voice with no rendition.
    expect(await synth.cachedRendition(userId, chunkId, 'mock', 'test-alt')).toBeNull()
  })

  it('refuses a cached-rendition lookup for another user\'s chunk', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const other = await createTestUser()
    await expect(synth.cachedRendition(other, chunkId, 'mock', 'test')).rejects.toThrow(
      /not found/i,
    )
  })

  it('refuses a chunk belonging to another user', async () => {
    const other = await createTestUser()
    await expect(synth.synthesizeChunk(other, chunkId, 'test', deps)).rejects.toThrow(
      /not found/i,
    )
  })

  it('reports book progress for a provider and voice', async () => {
    const before = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(before.total).toBeGreaterThan(0)
    expect(before.ready).toBe(0)

    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const after = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(after.ready).toBe(1)
    expect(after.failed).toBe(0)
  })

  it('counts progress per voice, not globally', async () => {
    // Neighbouring case to the one below: a rendition for voice A must not
    // count as ready when the caller asks about voice B.
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    const otherVoice = await synth.bookProgress(userId, bookId, 'mock', 'test-alt')
    expect(otherVoice.ready).toBe(0)
  })

  // Pins finding 6: chunks.status is a single column shared across every
  // voice, so a 'failed' status left behind by a different voice's attempt
  // must not count as failed for a voice that already has its own
  // rendition — otherwise ready + failed can exceed total (the reviewer
  // reproduced {total:1, ready:1, failed:1} from a single chunk). Verified
  // this test fails (failed === 1) when bookProgress's failed count is
  // reverted to a plain `chunks.status = 'failed'` filter with no join on
  // the requested provider/voice.
  it('does not count a chunk as failed for a voice it already has a rendition for', async () => {
    await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    // Simulate a stale 'failed' status left by a different voice's attempt.
    await db.update(schema.chunks).set({ status: 'failed' }).where(eq(schema.chunks.id, chunkId))

    const progress = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(progress.ready).toBe(1)
    expect(progress.failed).toBe(0)
    expect(progress.ready + progress.failed).toBeLessThanOrEqual(progress.total)
  })

  // Regression: a reader who cleared their browser's cache (and with it
  // IndexedDB, where browser-storage audio lives) was still told "78 of
  // 1105 passages have audio" on sign-in. bookProgress counted rendition
  // ROWS, not bytes: in browser-storage mode (LOCAL_STORAGE_DIR unset) the
  // server keeps a bookkeeping row with storage_key NULL after the audio
  // was generated, and that row survived the cache clear even though the
  // bytes did not. buildTimeline already gets this right (generated
  // requires storageKey !== null); bookProgress's `ready` filter did not
  // check storageKey at all, so it counted a chunk as ready when nothing
  // playable existed for it anywhere. Verified this test fails
  // (ready === 1) when the `and audioRenditions.storageKey is not null`
  // clause is removed from bookProgress's `ready` filter.
  it('does not count a rendition row with no storage key as ready', async () => {
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: null,
      durationMs: 1000,
    })

    const progress = await synth.bookProgress(userId, bookId, 'mock', 'test')
    expect(progress.ready).toBe(0)
    expect(progress.ready + progress.failed).toBeLessThanOrEqual(progress.total)
  })

  // Pins the "skip" half of rule 2: a chunk that already has normalizedText
  // must not re-normalize on a later voice. RulesNormalizer is deterministic,
  // so comparing the resulting text (as the pre-existing voice test does)
  // cannot detect a re-run — only a call-count spy can. Verified this test
  // fails (calls === 2) when synthesize.ts's `if (!normalized)` is mutated
  // to `if (true)`.
  it('normalizes only once across a voice switch', async () => {
    let calls = 0
    const countingNormalizer: TextNormalizer = {
      id: deps.normalizer.id,
      normalize: async (text, context) => {
        calls += 1
        return deps.normalizer.normalize(text, context)
      },
    }
    const countingDeps = { ...deps, normalizer: countingNormalizer }

    await synth.synthesizeChunk(userId, chunkId, 'test', countingDeps)
    await synth.synthesizeChunk(userId, chunkId, 'test-alt', countingDeps)

    expect(calls).toBe(1)
  })

  // Pins finding 2: two concurrent calls for the same (chunk, provider,
  // voice) must not surface a raw unique-constraint driver error to either
  // caller. Verified this test fails (one promise rejects with a
  // PostgresError about "renditions_chunk_provider_voice_uq") when the
  // insert's unique-violation catch in synthesize.ts is removed.
  it('resolves both concurrent calls for the same chunk and voice', async () => {
    const [a, b] = await Promise.all([
      synth.synthesizeChunk(userId, chunkId, 'test', deps),
      synth.synthesizeChunk(userId, chunkId, 'test', deps),
    ])

    expect(a.renditionId).toBe(b.renditionId)
    expect([a.cached, b.cached].filter((c) => c === false)).toHaveLength(1)

    const rows = await db.select().from(schema.audioRenditions)
    expect(rows).toHaveLength(1)
  })

  // Pins finding 3: a failure AFTER tts.synthesize (here, storage.put) must
  // still mark the chunk failed with the attempt counted, not strand it in
  // 'synthesizing' with attempts still 0. Verified this test fails
  // (status stays 'synthesizing', attempts stays 0) when the try block in
  // synthesize.ts is narrowed back to wrap only `deps.tts.synthesize(...)`.
  it('marks the chunk failed when storage fails after synthesis', async () => {
    const brokenStorage = failingStorage(new Error('disk exploded'))
    await expect(
      synth.synthesizeChunk(userId, chunkId, 'test', { ...deps, storage: brokenStorage }),
    ).rejects.toThrow(/disk exploded/)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).toBe('failed')
    expect(content!.chunks[0].attempts).toBe(1)
    expect(content!.chunks[0].errorMessage).toContain('disk exploded')
  })

  // Pins finding 4: a rendition that exists while the chunk status lags
  // behind (e.g. the process died right after the insert) must be repaired
  // to 'ready' on the next cache-hit call, not left stuck forever. Verified
  // this test fails (status stays 'synthesizing') when the repair branch on
  // the cache-hit path in synthesize.ts is removed.
  it('repairs a chunk stranded in synthesizing when its rendition already exists', async () => {
    await db
      .update(schema.chunks)
      .set({ status: 'synthesizing', normalizedText: 'stub text' })
      .where(eq(schema.chunks.id, chunkId))
    await db.insert(schema.audioRenditions).values({
      chunkId,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: 'renditions/mock/test-stub/stub.mp3',
      durationMs: 1000,
    })

    const result = await synth.synthesizeChunk(userId, chunkId, 'test', deps)
    expect(result.cached).toBe(true)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content!.chunks[0].status).toBe('ready')
  })

  describe('prepareChunk and storeRendition', () => {
    it('returns the text to speak and persists the normalization once', async () => {
      const { chunkId } = await seedChunk('Dr. Smith paid $5.')
      const first = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      })
      expect(first.cached).toBe(false)
      if (first.cached) throw new Error('unreachable')
      expect(first.text).toContain('Doctor')

      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.normalizedText).toBe(first.text)
      expect(row.normalizerId).toBe('rules')
    })

    // The browser maps word timings from the spoken text back onto the raw
    // text the reader shows, so `edits` must belong to exactly the text that
    // was sent. Text from anything but the rules pipeline (Gemini) has no
    // exact map, and claiming one would highlight the wrong words - null
    // makes the client fall back to the estimate instead.
    it('sends a normalization map only for text the rules pass produced', async () => {
      const { chunkId } = await seedChunk('Dr. Smith.')
      const fresh = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      })
      if (fresh.cached) throw new Error('unreachable')
      expect(fresh.edits).not.toBeNull()
      expect(fresh.text.startsWith('Doctor')).toBe(true)
      expect(toRawRange(fresh.edits!, 0, 'Doctor'.length)).toEqual([0, 'Dr.'.length])

      // Same chunk, now carrying text some other normalizer wrote.
      await db
        .update(schema.chunks)
        .set({ normalizedText: 'Doctor Smith, with feeling.', normalizerId: 'gemini' })
        .where(eq(schema.chunks.id, chunkId))
      const foreign = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'bm_george', {
        normalizer: new RulesNormalizer(),
      })
      if (foreign.cached) throw new Error('unreachable')
      expect(foreign.text).toBe('Doctor Smith, with feeling.')
      expect(foreign.edits).toBeNull()
    })

    it('does not re-normalize a chunk that already has text', async () => {
      const { chunkId } = await seedChunk('Dr. Smith paid $5.')
      const normalize = vi.fn(async (t: string) => ({ text: `normalized:${t}`, degraded: false }))
      const spy = { id: 'spy', normalize }
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', { normalizer: spy })
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'bm_george', { normalizer: spy })
      expect(normalize).toHaveBeenCalledTimes(1)
    })

    it('re-normalizes text an older rules pass wrote', async () => {
      // Regression: EMA was normalized to "E. M. A." (read "ee, em, uh") and
      // the persisted text was reused forever, so fixing the rule never
      // reached a passage normalized before the fix.
      const { chunkId } = await seedChunk('The 20 EMA rose.')
      await db
        .update(schema.chunks)
        .set({ normalizedText: 'The 20 E. M. A. rose.', normalizerId: 'rules' })
        .where(eq(schema.chunks.id, chunkId))
      const again = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      })
      if (again.cached) throw new Error('unreachable')
      expect(again.text).toBe('The twenty ee-em-eigh rose.')
      expect(again.edits).not.toBeNull()
    })

    it('does not hand a German voice English words', async () => {
      // Regression: the English rules ran whatever the voice, so a German
      // voice was given "Im Jahr eighteen seventy-nine kamen three". Only the
      // pause rules (the brackets here) hold in every language.
      const raw = 'Im Jahr 1879 kamen 3 Gäste (um 9:05) an.'
      const { chunkId } = await seedChunk(raw)
      const deps = { normalizer: new RulesNormalizer() }
      const german = await prepare.prepareChunk(userId, chunkId, 'piper', 'de_DE-thorsten-medium', deps)
      if (german.cached) throw new Error('unreachable')
      expect(german.text).toBe('Im Jahr 1879 kamen 3 Gäste, um 9:05, an.')
      // Word timings still land on the page's own words after the new comma.
      const at = german.text.indexOf('9:05')
      expect(raw.slice(...toRawRange(german.edits!, at, at + 4))).toBe('9:05')

      // The chunk's stored text is shared by every voice, so the German pass
      // must not become what an English voice is later given.
      const english = await prepare.prepareChunk(userId, chunkId, 'piper', 'en_US-joe-medium', deps)
      if (english.cached) throw new Error('unreachable')
      expect(english.text).toContain('eighteen seventy-nine')
    })

    it('short-circuits when a rendition already exists for that voice', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await reserveCloud(bookId)
      const normalize = vi.fn(async (t: string) => ({ text: t, degraded: false }))
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: { id: 'spy', normalize },
      })
      await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
        deviceId: 'laptop',
      })
      normalize.mockClear()

      const again = await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: { id: 'spy', normalize },
      })
      expect(again.cached).toBe(true)
      expect(normalize).not.toHaveBeenCalled()
    })

    // Pins finding 2 of the final whole-phase review. prepareChunk used to
    // stamp 'synthesizing' at the end, but on the browser path nothing
    // server-side ever marks the chunk failed - a closed tab or a WASM
    // out-of-memory stranded it at 'synthesizing' with attempts still 0, so
    // bookProgress's failed count was structurally always 0 and the user
    // could not see which chunks were missing. 'normalized' is the truth:
    // the server's half is done and the audio does not exist yet.
    it('leaves the chunk normalized, not stranded in synthesizing', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      })

      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).toBe('normalized')
      expect(row.status).not.toBe('synthesizing')
    })

    // The same must hold on the second prepare, which skips normalization
    // entirely - that path had no status write left at all once the
    // 'synthesizing' stamp was the only one after the normalize branch.
    it('leaves a re-prepared chunk normalized too', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      const deps = { normalizer: new RulesNormalizer() }
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', deps)
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'bm_george', deps)

      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).toBe('normalized')
    })

    // storeRendition still owns the terminal states, so dropping the
    // transient one must not change what a finished chunk reports.
    it('still reaches ready once the browser uploads its audio', async () => {
      const { bookId, chunkId } = await seedChunk('Hello there.')
      await reserveCloud(bookId)
      await prepare.prepareChunk(userId, chunkId, 'kokoro', 'af_heart', {
        normalizer: new RulesNormalizer(),
      })
      await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
        deviceId: 'laptop',
      })

      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).toBe('ready')
      expect(await synth.bookProgress(userId, bookId, 'kokoro', 'af_heart')).toMatchObject({
        ready: 1,
        failed: 0,
      })
    })

    it('refuses a chunk belonging to another user', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      await expect(
        prepare.prepareChunk(otherUserId, chunkId, 'kokoro', 'af_heart', {
          normalizer: new RulesNormalizer(),
        }),
      ).rejects.toThrow(NotFoundError)
      await expect(
        prepare.storeRendition(otherUserId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
          deviceId: 'laptop',
        }),
      ).rejects.toThrow(NotFoundError)
    })

    it('stores the bytes, records the rendition and marks the chunk ready', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await reserveCloud(bookId)
      const bytes = mp3Fixture()
      const result = await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', bytes, 2500, { deviceId: 'laptop' },
      )
      expect(result.cached).toBe(false)
      expect(result.durationMs).toBe(2500)
      expect(result.sizeBytes).toBe(bytes.byteLength)

      const [rendition] = await db
        .select()
        .from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.id, result.renditionId))
      // storeRendition writes through getFileStorage(), not this test's own
      // per-test `storage` - that instance is only for synthesizeChunk's
      // deps above.
      expect(await getFileStorage().get(rendition.storageKey!)).toEqual(bytes)

      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).toBe('ready')
    })

    it('un-parks a quota_exhausted book on a successful store', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await reserveCloud(bookId)
      await db
        .update(schema.books)
        .set({ status: 'quota_exhausted' })
        .where(eq(schema.books.id, bookId))
      await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
        deviceId: 'laptop',
      })
      const [book] = await db.select().from(schema.books).where(eq(schema.books.id, bookId))
      expect(book.status).toBe('ready')
    })

    it('treats a repeat upload for the same voice as a cache hit', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await reserveCloud(bookId)
      const first = await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, { deviceId: 'laptop' },
      )
      const second = await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, { deviceId: 'laptop' },
      )
      expect(second.cached).toBe(true)
      expect(second.renditionId).toBe(first.renditionId)

      const rows = await db
        .select()
        .from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(rows).toHaveLength(1)
    })

    it('rejects bytes that are not MP3 without storing anything', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      await expect(
        prepare.storeRendition(
          userId, chunkId, 'kokoro', 'af_heart', new Uint8Array([1, 2, 3]), 1000, { deviceId: 'laptop' },
        ),
      ).rejects.toThrow(/not.*mp3/i)
      const rows = await db
        .select()
        .from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(rows).toHaveLength(0)

      // Validation must run before the failure try/catch, so a malformed
      // upload never marks a previously-fine chunk as failed. A row count
      // of zero alone cannot catch a regression that moves the check inside
      // the try block, since that path also stores nothing — only the
      // chunk's own status and attempts count that.
      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).not.toBe('failed')
      expect(row.attempts).toBe(0)
    })

    it('rejects a nonsensical duration', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      await expect(
        prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 0, { deviceId: 'laptop' }),
      ).rejects.toThrow(/duration/i)
      await expect(
        prepare.storeRendition(
          userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 60 * 60 * 1000, { deviceId: 'laptop' },
        ),
      ).rejects.toThrow(/duration/i)

      // Same rationale as above: assert the ordering, not just the absence
      // of a stored rendition.
      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).not.toBe('failed')
      expect(row.attempts).toBe(0)
    })
  })

  describe('renditions with no server bytes', () => {
    it('does not report a cache hit when the rendition has no storage key', async () => {
      // A row with a null key means SOME browser holds the audio, not
      // necessarily this one. Treating it as a hit is how a second device
      // gets told every chunk is done and skips a book it cannot play - the
      // same failure as a /tmp rendition on Vercel, where the row outlived
      // the file.
      const { chunkId } = await seedChunk('Hello there.')
      await db.insert(schema.audioRenditions).values({
        chunkId, providerId: 'kokoro', voiceId: 'af_heart',
        storageKey: null, durationMs: 1234,
      })
      expect(await prepare.cachedRendition(userId, chunkId, 'kokoro', 'af_heart')).toBeNull()
    })

    it('still reports a cache hit when the bytes are on the server', async () => {
      const { chunkId } = await seedChunk('Hello there.')
      await db.insert(schema.audioRenditions).values({
        chunkId, providerId: 'kokoro', voiceId: 'af_heart',
        storageKey: 'renditions/kokoro/v/k.mp3', durationMs: 1234,
      })
      expect(await prepare.cachedRendition(userId, chunkId, 'kokoro', 'af_heart')).toMatchObject({
        cached: true, durationMs: 1234,
      })
    })

    it('stores a null key and no bytes for a device book', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      const result = await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', null, 5000, { deviceId: 'laptop' },
      )
      expect(result.durationMs).toBe(5000)
      expect(result.sizeBytes).toBeNull()
      const [row] = await db
        .select().from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(row.storageKey).toBeNull()
      expect(row.durationMs).toBe(5000)
    })

    // Read-along: each duration-only report carries the words' start times for
    // that audio. A regenerated voice is different audio, so a report without
    // timings must clear the old ones (they would highlight the wrong words),
    // and timings that cannot belong to this chunk are dropped rather than
    // failing the passage's upload.
    it('stores word timings, clears them on a regenerate without any, and drops invalid ones', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      const stored = async () => {
        const [row] = await db
          .select().from(schema.audioRenditions)
          .where(eq(schema.audioRenditions.chunkId, chunkId))
        return row.wordTimings
      }
      const report = (durationMs: number, timings?: unknown) =>
        prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, durationMs, {
          deviceId: 'laptop', timings,
        })

      await report(5000, [[0, 5, 46], [6, 11, 400]])
      expect(await stored()).toEqual([[0, 5, 46], [6, 11, 400]])

      await report(5000)
      expect(await stored()).toBeNull()

      await report(5000, [[0, 5, 46]])
      // Ends past the 12 characters of raw text: cannot be this chunk's.
      await expect(report(5000, [[0, 99, 46]])).resolves.toMatchObject({ durationMs: 5000 })
      expect(await stored()).toBeNull()
    })

    // The JSON duration-only report always comes first and carries the
    // timings; the bytes follow later through the upload queue with no
    // timings of their own. That second write must not wipe the first.
    it('keeps the word timings when the bytes arrive afterwards', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'cloud' })
      await reserveCloud(bookId)
      await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 1000, {
        deviceId: 'laptop', timings: [[0, 5, 46]],
      })
      await prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', mp3Fixture(), 1000, {
        deviceId: 'laptop',
      })
      const [row] = await db
        .select().from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(row.storageKey).not.toBeNull()
      expect(row.wordTimings).toEqual([[0, 5, 46]])
    })

    // I3 (final review): getFileStorage() used to be resolved unconditionally
    // at the top of storeRendition, so a dev server with LOCAL_STORAGE_DIR
    // unset (the deployment the controller runs) threw on every
    // duration-only report - including this one, which never touches a
    // file at all. Verified this test fails (throws "LOCAL_STORAGE_DIR is
    // required") when getFileStorage() is hoisted back above the branch.
    it('accepts a duration-only report with LOCAL_STORAGE_DIR unset', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      const saved = process.env.LOCAL_STORAGE_DIR
      delete process.env.LOCAL_STORAGE_DIR
      adapters.__resetAdaptersForTest()
      try {
        const result = await prepare.storeRendition(
          userId, chunkId, 'kokoro', 'af_heart', null, 5000, { deviceId: 'laptop' },
        )
        expect(result.durationMs).toBe(5000)
        expect(result.sizeBytes).toBeNull()
      } finally {
        process.env.LOCAL_STORAGE_DIR = saved
        adapters.__resetAdaptersForTest()
      }
    })

    it('marks the chunk ready even though no bytes reached the server', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', null, 5000, { deviceId: 'laptop' },
      )
      const [row] = await db.select().from(schema.chunks).where(eq(schema.chunks.id, chunkId))
      expect(row.status).toBe('ready')
    })

    it('upserts the duration when the same chunk is regenerated', async () => {
      // hit() no longer short-circuits a null key, so a regenerated chunk
      // reaches the insert and loses the unique race against its own earlier
      // row. The duration just measured is the current truth; returning the
      // stale one would leave the timeline built from audio that is gone.
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', null, 5000, { deviceId: 'laptop' },
      )
      const second = await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', null, 6200, { deviceId: 'laptop' },
      )
      expect(second.durationMs).toBe(6200)
      const rows = await db
        .select().from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(rows).toHaveLength(1)
      expect(rows[0].durationMs).toBe(6200)
    })

    it('still rejects a nonsensical duration for a duration-only report', async () => {
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      await expect(
        prepare.storeRendition(userId, chunkId, 'kokoro', 'af_heart', null, 0, { deviceId: 'laptop' }),
      ).rejects.toThrow(/duration/i)
    })

    it('leaves a device-held rendition out of the audio route\'s reach', async () => {
      // canUserAccessKey answers from storage keys; a null key is not a key,
      // so nothing can be fetched for it by construction.
      const { chunkId, bookId } = await seedChunk('Hello there.')
      await setHome(bookId, { home: 'device', deviceId: 'laptop' })
      await prepare.storeRendition(
        userId, chunkId, 'kokoro', 'af_heart', null, 5000, { deviceId: 'laptop' },
      )
      const [row] = await db
        .select().from(schema.audioRenditions)
        .where(eq(schema.audioRenditions.chunkId, chunkId))
      expect(row.storageKey).toBeNull()
    })
  })
})

describe('renditionKey', () => {
  it('is stable and storage-safe', async () => {
    const { renditionKey } = await import('../synthesize')
    const key = renditionKey('abc-123', 'gemini', 'Kore')
    expect(key).toMatch(/^[A-Za-z0-9][A-Za-z0-9/_-]*\.mp3$/)
    expect(renditionKey('abc-123', 'gemini', 'Kore')).toBe(key)
    expect(renditionKey('abc-123', 'gemini', 'Puck')).not.toBe(key)
  })

  // Pins finding 5: slug() alone maps both "a.b" and "a-b" to "a-b", so
  // distinct voice ids could collide on one storage key. Verified this test
  // fails (keys equal) when the shortHash suffix is removed from
  // renditionKey in synthesize.ts.
  it('gives distinct voice ids distinct keys even when their slugs collide', async () => {
    const { renditionKey } = await import('../synthesize')
    const a = renditionKey('c1', 'gemini', 'a.b')
    const b = renditionKey('c1', 'gemini', 'a-b')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9][A-Za-z0-9/_-]*\.mp3$/)
    expect(b).toMatch(/^[A-Za-z0-9][A-Za-z0-9/_-]*\.mp3$/)
  })
})
