import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chapters, chunks, users } from '@/lib/db/schema'
import { assertCanCreateBook, LimitExceededError } from '@/lib/limits'

const ME = 'limits-me'
const OTHER = 'limits-other'
const ids = [ME, OTHER]

async function seedBook(userId: string, bookId: string, chunkSpecs: { id: string; text: string }[]) {
  await db.insert(books).values({
    id: bookId, userId, title: bookId, sourceFilename: `${bookId}.epub`, status: 'ready',
  })
  await db.insert(chapters).values({
    id: `${bookId}-ch`, bookId, index: 0, title: 'One', charStart: 0, charEnd: 1, matter: 'body',
  })
  if (chunkSpecs.length > 0) {
    await db.insert(chunks).values(
      chunkSpecs.map((c, i) => ({
        id: c.id, bookId, chapterId: `${bookId}-ch`, index: i, rawText: c.text,
        wordCount: 1, charStart: 0, charEnd: c.text.length, status: 'ready' as const,
        sentenceOffsets: [],
      })),
    )
  }
}

beforeEach(async () => {
  await db.delete(users).where(inArray(users.id, ids))
  await db.insert(users).values(ids.map((id) => ({ id, email: `${id}@example.com` })))
  delete process.env.LIMIT_BOOKS
})

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, ids))
})

describe('what one account may do', () => {
  it('counts books per account, not across the service', async () => {
    process.env.LIMIT_BOOKS = '2'
    await seedBook(ME, 'b1', [])
    await seedBook(OTHER, 'b2', [])
    await seedBook(OTHER, 'b3', [])

    // Two of mine is the cap; the other account's three are none of my business.
    await expect(assertCanCreateBook(ME)).resolves.toBeUndefined()
    await seedBook(ME, 'b4', [])
    await expect(assertCanCreateBook(ME)).rejects.toBeInstanceOf(LimitExceededError)
  })

  it('does not cap the operator\'s library, and caps everyone else', async () => {
    process.env.LIMIT_BOOKS = '1'
    process.env.ADMIN_EMAILS = `${ME}@example.com`
    try {
      await seedBook(ME, 'admin-b1', [])
      await seedBook(OTHER, 'other-b1', [])
      await expect(assertCanCreateBook(ME)).resolves.toBeUndefined()
      await expect(assertCanCreateBook(OTHER)).rejects.toBeInstanceOf(LimitExceededError)
    } finally {
      delete process.env.ADMIN_EMAILS
    }
  })
})
