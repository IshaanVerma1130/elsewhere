import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { asc, eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

describe.skipIf(!TEST_DB)('setNarrationRange', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let range: typeof import('../narration-range')
  let ingest: typeof import('@/lib/pipeline/ingest')
  const users: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    range = await import('../narration-range')
    ingest = await import('@/lib/pipeline/ingest')
  })

  afterEach(async () => {
    if (users.length) await db.delete(schema.users).where(inArray(schema.users.id, users.splice(0)))
  })

  async function bookOf(titles: string[]) {
    const userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    users.push(userId)
    const { id: bookId } = await ingest.createBook(userId, { title: 'T', author: 'A', sourceFilename: 't.epub' })
    const rows = await db
      .insert(schema.chapters)
      .values(titles.map((title, index) => ({ bookId, index, title, charStart: 0, charEnd: 1 })))
      .returning({ id: schema.chapters.id })
    return { userId, bookId, ids: rows.map((r) => r.id) }
  }

  const matters = async (bookId: string) =>
    (await db.select({ m: schema.chapters.matter }).from(schema.chapters).where(eq(schema.chapters.bookId, bookId)).orderBy(asc(schema.chapters.index))).map((r) => r.m)

  it('labels chapters before the range front, after it back, and the range itself body', async () => {
    const { userId, bookId, ids } = await bookOf(['Cover', 'Copyright', 'One', 'Two', 'Index'])
    await range.setNarrationRange(userId, bookId, ids[2], ids[3])
    expect(await matters(bookId)).toEqual(['front', 'front', 'body', 'body', 'back'])
    // Widening takes front matter back in: nothing was lost by narrowing.
    await range.setNarrationRange(userId, bookId, ids[1], ids[4])
    expect(await matters(bookId)).toEqual(['front', 'body', 'body', 'body', 'body'])
  })

  it("answers not-found for another reader's book and rejects a backwards range", async () => {
    const { userId, bookId, ids } = await bookOf(['One', 'Two'])
    await expect(range.setNarrationRange(crypto.randomUUID(), bookId, ids[0], ids[1])).rejects.toBeInstanceOf(ingest.NotFoundError)
    await expect(range.setNarrationRange(userId, bookId, ids[1], ids[0])).rejects.toBeInstanceOf(range.NarrationRangeError)
  })
})
