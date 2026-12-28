import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { inArray, eq } from 'drizzle-orm'
import { RulesNormalizer } from '@/lib/adapters/normalizer/rules'
import { encodeMp3 } from '@/lib/audio/mp3'

const TEST_DB = process.env.DATABASE_URL_TEST
const HOUR_MS = 3_600_000
const VOICE = 'amy'

describe.skipIf(!TEST_DB)('the monthly narration cap', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let synth: typeof import('@/lib/pipeline/synthesize')
  let quota: typeof import('@/lib/storage/quota')
  let ent: typeof import('../entitlements')
  let limits: typeof import('@/lib/limits')
  let userId: string
  let email: string
  // Users this file creates; everything else cascades from them (the ledger
  // included), so deleting these is the whole cleanup. The database is
  // shared with other integration files - see vitest.config.ts.
  let createdUserIds: string[]
  const deps = { normalizer: new RulesNormalizer() }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    synth = await import('@/lib/pipeline/synthesize')
    quota = await import('@/lib/storage/quota')
    ent = await import('../entitlements')
    limits = await import('@/lib/limits')
  })

  beforeEach(async () => {
    createdUserIds = []
    userId = crypto.randomUUID()
    email = `${userId}@test.dev`
    await db.insert(schema.users).values({ id: userId, email })
    createdUserIds.push(userId)
    // Defaults, whatever the developer's own .env says.
    delete process.env.LIMIT_NARRATION_MS_PER_MONTH
    delete process.env.LIMIT_MEMBER_CLOUD_AUDIO_BYTES
    delete process.env.ADMIN_EMAILS
  })

  afterEach(async () => {
    delete process.env.ADMIN_EMAILS
    await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  /** A device-home book of two short chapters, so two chunks; returns their ids. */
  async function seedBook(): Promise<{ bookId: string; chunkIds: string[] }> {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'The first chapter has just this one short sentence.' },
      { index: 1, title: 'Two', text: 'The second chapter also has just one short sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    await db
      .update(schema.books)
      .set({ audioHome: 'device', audioDeviceId: 'laptop' })
      .where(eq(schema.books.id, bookId))
    const content = await ingest.getBookWithContent(userId, bookId)
    const chunkIds = [...content!.chunks].sort((a, b) => a.index - b.index).map((c) => c.id)
    return { bookId, chunkIds }
  }

  /** Hours already spent, as the ledger would hold them. chunkId has no FK, so none need exist. */
  async function seedLedger(ms: number, createdAt = new Date()) {
    await db.insert(schema.narrationUsage).values({
      userId,
      chunkId: `seed-${crypto.randomUUID()}`,
      providerId: 'piper',
      voiceId: VOICE,
      durationMs: ms,
      createdAt,
    })
  }

  it('still counts hours after the book is deleted (the old cap forgot them)', async () => {
    // Regression: the cap used to count audio_renditions rows, which cascade
    // away with the book, so delete-and-re-add reset a free user's month.
    const { bookId, chunkIds } = await seedBook()
    await synth.storeRendition(userId, chunkIds[0], 'piper', VOICE, null, 1_500_000, { deviceId: 'laptop' })

    await ingest.deleteBook(userId, bookId)

    expect(await ent.narrationUsedMs(userId, new Date(0))).toBe(1_500_000)
  })

  it('moving audio to the cloud does not spend hours', async () => {
    // Regression: storeRendition recorded narration on the byte-upload path
    // too. Moving a device book to the cloud uploads every held passage,
    // including audio made before the ledger existed, so a free user who
    // moved one long book was billed hours for audio they did not narrate.
    // Only the runner's duration-only report after a fresh synthesis counts.
    const { bookId, chunkIds } = await seedBook()
    await db.insert(schema.audioRenditions).values({
      chunkId: chunkIds[0], providerId: 'piper', voiceId: VOICE, storageKey: null, durationMs: 600_000,
    })
    await quota.reserve(userId, bookId, { kind: 'move-to-cloud', bytes: 1_000_000, deviceId: 'laptop' })

    await synth.storeRendition(
      userId, chunkIds[0], 'piper', VOICE, encodeMp3(new Int16Array(24000), 24000), 600_000, { deviceId: 'laptop' },
    )

    expect(await ent.narrationUsedMs(userId, new Date(0))).toBe(0)
  })

  it('refuses prepare at 20 hours with reason "hours", but a cached passage still plays', async () => {
    const { chunkIds } = await seedBook()
    const [cachedChunk, freshChunk] = chunkIds
    await db.insert(schema.audioRenditions).values({
      chunkId: cachedChunk, providerId: 'piper', voiceId: VOICE, storageKey: 'r/cached.mp3', durationMs: 1000,
    })
    await seedLedger(20 * HOUR_MS)

    await expect(synth.prepareChunk(userId, freshChunk, 'piper', VOICE, deps)).rejects.toMatchObject({
      reason: 'hours',
    })
    await expect(synth.prepareChunk(userId, cachedChunk, 'piper', VOICE, deps)).resolves.toMatchObject({
      cached: true,
    })
  })

  it('does not count last month toward this month', async () => {
    await seedLedger(20 * HOUR_MS, new Date('2026-10-31T23:59:00Z'))
    const now = new Date('2026-11-01T00:01:00Z')

    expect((await ent.entitlementsFor(userId, now)).narrationWindowStart).toEqual(
      new Date('2026-11-01T00:00:00Z'),
    )
    await expect(limits.assertCanNarrate(userId, now)).resolves.toBeUndefined()
  })

  it('gives an admin Member entitlements, with no narration cap', async () => {
    process.env.ADMIN_EMAILS = email
    await seedLedger(20 * HOUR_MS)

    expect(await ent.entitlementsFor(userId)).toMatchObject({
      plan: 'member',
      books: null,
      narrationMsPerMonth: null,
      cloudAudioBytes: 20 * 1024 ** 3,
    })
    await expect(limits.assertCanNarrate(userId)).resolves.toBeUndefined()
  })
})
