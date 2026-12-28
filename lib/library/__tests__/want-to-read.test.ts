import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, users, wantToRead } from '@/lib/db/schema'
import { createBook, NotFoundError } from '@/lib/pipeline/ingest'
import { libraryGutenbergIds, listWantToRead, removeWantToRead, saveWantToRead } from '@/lib/library/want-to-read'

// Gutendex knows one book here; anything else it will not serve.
vi.mock('@/lib/gutenberg/gutendex', async (orig) => ({
  ...(await orig<typeof import('@/lib/gutenberg/gutendex')>()),
  lookupStoreBook: vi.fn(async (id: number) =>
    id === 84 ? { id: 84, title: 'Frankenstein', authors: ['Mary Wollstonecraft Shelley'] } : null,
  ),
}))

const USER = 'wtr-user'
const OTHER = 'wtr-other'

beforeAll(async () => {
  await db.insert(users).values([
    { id: USER, email: 'wtr-user@test.local' },
    { id: OTHER, email: 'wtr-other@test.local' },
  ])
})

afterAll(async () => {
  await db.delete(users).where(eq(users.id, USER))
  await db.delete(users).where(eq(users.id, OTHER))
})

describe('a book added from the Store', () => {
  it('remembers its Gutenberg number and leaves Want to read', async () => {
    await db.insert(wantToRead).values([
      { userId: USER, gutenbergId: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle' },
      { userId: OTHER, gutenbergId: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle' },
    ])
    const { id } = await createBook(USER, { title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', sourceFilename: 'x.epub', gutenbergId: 1661 })

    const [book] = await db.select().from(books).where(eq(books.id, id))
    expect(book.gutenbergId).toBe(1661)
    // What the Store reads to mark it "In your Library".
    expect((await libraryGutenbergIds(USER)).get(1661)).toBe(id)
    const mine = await db.select().from(wantToRead).where(and(eq(wantToRead.userId, USER), eq(wantToRead.gutenbergId, 1661)))
    expect(mine).toHaveLength(0)
    // Another reader's list is theirs.
    const theirs = await db.select().from(wantToRead).where(eq(wantToRead.userId, OTHER))
    expect(theirs).toHaveLength(1)
  })
})

describe('Want to read', () => {
  it('belongs to one account: another cannot remove it, and an unknown book is not saved', async () => {
    await saveWantToRead(USER, 84)
    await saveWantToRead(USER, 84) // twice is once
    expect((await listWantToRead(USER)).map((b) => [b.gutenbergId, b.title])).toEqual([[84, 'Frankenstein']])

    await expect(removeWantToRead(OTHER, 84)).rejects.toBeInstanceOf(NotFoundError)
    expect(await listWantToRead(USER)).toHaveLength(1)

    await expect(saveWantToRead(USER, 999999)).rejects.toBeInstanceOf(NotFoundError)
    await removeWantToRead(USER, 84)
    expect(await listWantToRead(USER)).toHaveLength(0)
  })
})
