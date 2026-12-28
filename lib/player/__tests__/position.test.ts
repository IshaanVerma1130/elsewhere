import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { db } from '@/lib/db'
import { books, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { getPosition, savePosition } from '../position'
import { NotFoundError } from '@/lib/pipeline/ingest'

const USER = 'pos-user'
const OTHER = 'pos-other'
const BOOK = 'pos-book'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'pos-user@test.local' },
    { id: OTHER, email: 'pos-other@test.local' },
  ])
  // sourceFilename is NOT NULL in the books table.
  await db.insert(books).values({
    id: BOOK, userId: USER, title: 'P', sourceFilename: 'p.epub', status: 'ready',
  })
})

afterAll(async () => {
  await db.delete(books).where(eq(books.id, BOOK))
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('playback position', () => {
  it('starts at the beginning when nothing was ever saved', async () => {
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 0, offsetMs: 0, charOffset: null })
  })

  it('round-trips a saved position', async () => {
    await savePosition(USER, BOOK, 12, 3400)
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 12, offsetMs: 3400, charOffset: null })
  })

  it('overwrites rather than accumulating rows', async () => {
    // The table's primary key is (userId, bookId), so a second save must
    // upsert. A plain insert would throw on the second call.
    await savePosition(USER, BOOK, 12, 3400)
    await savePosition(USER, BOOK, 30, 10)
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 30, offsetMs: 10, charOffset: null })
  })

  it('forgets the word a reading save kept once the audio saves the place', async () => {
    // A reader's save names a word; the audio names a second. Keeping the
    // old word beside a newer second reopened the book on text the reader
    // had long since passed.
    await savePosition(USER, BOOK, 40, 0, { charOffset: 612 })
    expect(await getPosition(USER, BOOK)).toEqual({ chunkIndex: 40, offsetMs: 0, charOffset: 612 })
    await savePosition(USER, BOOK, 44, 9000)
    expect((await getPosition(USER, BOOK)).charOffset).toBeNull()
  })

  it("treats another user's book as nonexistent when saving", async () => {
    await expect(savePosition(OTHER, BOOK, 5, 0)).rejects.toThrow(NotFoundError)
  })

  it("treats another user's book as nonexistent when reading", async () => {
    await expect(getPosition(OTHER, BOOK)).rejects.toThrow(NotFoundError)
  })

  it('rejects a negative position rather than storing it', async () => {
    await expect(savePosition(USER, BOOK, -1, 0)).rejects.toThrow()
    await expect(savePosition(USER, BOOK, 0, -5)).rejects.toThrow()
  })
})
