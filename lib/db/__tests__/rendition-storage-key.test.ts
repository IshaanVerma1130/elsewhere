import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, books, chapters, chunks, users } from '@/lib/db/schema'

const USER = 'storagekey-user'

async function seed() {
  await db.insert(users).values({ id: USER, email: `${USER}@example.com` })
  await db.insert(books).values({
    id: 'sk-book', userId: USER, title: 'sk', sourceFilename: 'sk.epub', status: 'ready',
  })
  await db.insert(chapters).values({
    id: 'sk-ch', bookId: 'sk-book', index: 0, title: 'One', charStart: 0, charEnd: 1, matter: 'body',
  })
  await db.insert(chunks).values(
    ['sk-a', 'sk-b'].map((id, i) => ({
      id, bookId: 'sk-book', chapterId: 'sk-ch', index: i, rawText: 'x',
      wordCount: 1, charStart: 0, charEnd: 1, status: 'ready' as const, sentenceOffsets: [],
    })),
  )
}

beforeEach(async () => {
  await db.delete(users).where(inArray(users.id, [USER]))
  await seed()
})

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, [USER]))
})

describe('a storage key identifies exactly one rendition', () => {
  it('refuses a second rendition claiming the same key', async () => {
    // /api/audio/[key] authorises by finding the rendition with this key
    // and checking who owns its book (lib/audio/access.ts). That check is
    // only sound while a key means ONE rendition: two rows sharing one
    // would let a reader's authorisation match another reader's audio.
    // Keys are already unique by construction - renditionKey() derives
    // them from (chunk, provider, voice) - so this pins the invariant
    // rather than introducing it.
    await db.insert(audioRenditions).values({
      chunkId: 'sk-a', providerId: 'kokoro', voiceId: 'af_heart',
      storageKey: 'shared-key', durationMs: 1000,
    })

    // A different chunk, so the (chunk, provider, voice) constraint is not
    // what refuses this - only the storage key is shared.
    await expect(
      db.insert(audioRenditions).values({
        chunkId: 'sk-b', providerId: 'kokoro', voiceId: 'af_heart',
        storageKey: 'shared-key', durationMs: 1000,
      }),
    ).rejects.toThrow()
  })
})
