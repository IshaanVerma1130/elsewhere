import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { asc, eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// Upgrade formatting may only ever attach markup; a book's chunks are what
// its audio, marks and notes are keyed to, so a file whose text differs must
// leave the book exactly as it was, and one that matches must keep every id.
describe.skipIf(!TEST_DB)('upgradeFormatting', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('@/lib/pipeline/ingest')
  let upgrade: typeof import('../upgrade')
  const users: string[] = []

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('@/lib/pipeline/ingest')
    upgrade = await import('../upgrade')
  })

  afterEach(async () => {
    if (users.length) await db.delete(schema.users).where(inArray(schema.users.id, users.splice(0)))
  })

  const sentence = (n: number) => `This is sentence number ${n} of a chapter long enough to need several passages. `
  const one = Array.from({ length: 120 }, (_, i) => sentence(i)).join('')
  const two = 'A short second chapter.'

  async function oldBook() {
    const userId = crypto.randomUUID()
    users.push(userId)
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    const { id } = await ingest.createBook(userId, { title: 'Old', author: null, sourceFilename: 'old.epub' })
    await ingest.addChapters(userId, id, [
      { index: 0, title: 'One', text: one },
      { index: 1, title: 'Two', text: two },
    ])
    const state = async () => ({
      chunks: await db.select().from(schema.chunks).where(eq(schema.chunks.bookId, id)).orderBy(asc(schema.chunks.index)),
      chapters: await db.select().from(schema.chapters).where(eq(schema.chapters.bookId, id)).orderBy(asc(schema.chapters.index)),
      book: (await db.select().from(schema.books).where(eq(schema.books.id, id)))[0],
    })
    return { userId, id, state }
  }

  it('writes nothing when the file’s text differs', async () => {
    const { userId, id, state } = await oldBook()
    const before = await state()
    const outcome = await upgrade.upgradeFormatting(userId, id, {
      css: '.x{}',
      chapters: [
        { text: one, blocks: [], html: '<p>one</p>' },
        { text: two.replace('short', 'brief'), blocks: [], html: '<p>two</p>' },
      ],
    })
    expect(outcome).toEqual({ ok: false, reason: 'text' })
    expect(await state()).toEqual(before)
  })

  it('attaches the markup and keeps every chunk id when the text matches', async () => {
    const { userId, id, state } = await oldBook()
    const before = await state()
    expect(before.chunks.length).toBeGreaterThan(2)
    const outcome = await upgrade.upgradeFormatting(userId, id, {
      css: '.x{}',
      chapters: [
        { text: one, blocks: [], html: '<p>one</p>' },
        { text: two, blocks: [], html: '<p>two</p>' },
      ],
    })
    expect(outcome.ok).toBe(true)
    const after = await state()
    expect(after.chunks).toEqual(before.chunks)
    expect(after.chapters.map((c) => c.html)).toEqual(['<p>one</p>', '<p>two</p>'])
    expect(after.book.css).toBe('.x{}')
  })

  it('answers another reader’s book as not found', async () => {
    const { id } = await oldBook()
    await expect(
      upgrade.upgradeFormatting(crypto.randomUUID(), id, { css: null, chapters: [] }),
    ).rejects.toBeInstanceOf(ingest.NotFoundError)
  })
})
