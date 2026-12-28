import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('unsavedBookVoice', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let unsavedBookVoice: typeof import('../default-voice').unsavedBookVoice
  const users: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    ;({ unsavedBookVoice } = await import('../default-voice'))
  })

  afterEach(async () => {
    if (users.length) await db.delete(schema.users).where(inArray(schema.users.id, users.splice(0)))
  })

  /** A book from before voices were saved with it: voiceId null. */
  async function legacyBook(userId: string, withAudio: boolean): Promise<string> {
    const { id } = await ingest.createBook(userId, { title: 'Old', author: null, sourceFilename: 'old.epub' })
    await db.update(schema.books).set({ voiceId: null }).where(eq(schema.books.id, id))
    await ingest.addChapters(userId, id, [{ index: 0, title: 'One', text: 'A sentence of prose.' }])
    if (withAudio) {
      const [chunk] = await db.select({ id: schema.chunks.id }).from(schema.chunks).where(eq(schema.chunks.bookId, id))
      await db.insert(schema.audioRenditions).values({ chunkId: chunk.id, providerId: 'piper', voiceId: 'en_US-ryan-medium', durationMs: 1000 })
    }
    return id
  }

  // Audio must survive: a legacy book's audio is keyed by the provider's
  // default (Ryan). Reading it in the reader's own default instead would
  // look that audio up under a key it was never stored by.
  it('keeps a legacy book with audio on the old default, and moves one without audio to the reader’s', async () => {
    const userId = crypto.randomUUID()
    users.push(userId)
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    await db.insert(schema.userSettings).values({ userId, defaultVoice: 'en_GB-alba-medium' })

    const narrated = await legacyBook(userId, true)
    expect(await unsavedBookVoice(userId, narrated, 'kokoro')).toBe('en_US-ryan-medium')

    const fresh = await legacyBook(userId, false)
    expect(await unsavedBookVoice(userId, fresh, 'kokoro')).toBe('en_GB-alba-medium')
    // Saved, so once it has audio the page keeps finding it.
    const [row] = await db.select({ voiceId: schema.books.voiceId }).from(schema.books).where(eq(schema.books.id, fresh))
    expect(row.voiceId).toBe('en_GB-alba-medium')
  })
})
