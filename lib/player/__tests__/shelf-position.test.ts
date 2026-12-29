import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, users } from '@/lib/db/schema'
import { positionsForShelf, savePosition } from '../position'

const ME = 'shelf-me'
const OTHER = 'shelf-other'
const ids = [ME, OTHER]

beforeEach(async () => {
  await db.delete(users).where(inArray(users.id, ids))
  await db.insert(users).values(ids.map((id) => ({ id, email: `${id}@example.com` })))
  await db.insert(books).values([
    { id: 'sb1', userId: ME, title: 'Mine', sourceFilename: 'a.epub', status: 'ready' },
    { id: 'sb2', userId: ME, title: 'Untouched', sourceFilename: 'b.epub', status: 'ready' },
    { id: 'sb3', userId: OTHER, title: 'Theirs', sourceFilename: 'c.epub', status: 'ready' },
  ])
})

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, ids))
})

describe('what the shelf says about where you were', () => {
  it('answers only for books actually started, by this reader', async () => {
    // A book opened and closed again writes {0, 0}. "Continue — 0 seconds
    // in" is noise on a shelf, so a position at the very start is not one.
    await savePosition(ME, 'sb1', 12, 3000, { chapterTitle: 'Chapter 4', remainingMs: 720_000 })
    await savePosition(ME, 'sb2', 0, 0, { chapterTitle: 'Chapter 1', remainingMs: 60_000 })
    await savePosition(OTHER, 'sb3', 5, 100, { chapterTitle: 'Theirs', remainingMs: 1000 })

    const shelf = await positionsForShelf(ME, ['sb1', 'sb2', 'sb3'])

    expect(shelf.get('sb1')).toMatchObject({ chapterTitle: 'Chapter 4', remainingMs: 720_000, chunkIndex: 12 })
    expect(shelf.has('sb2')).toBe(false)
    expect(shelf.has('sb3')).toBe(false)
  })

  it('survives a client that sends no hint at all', async () => {
    // The hint decorates a card. An older client, or one that cannot work
    // out the chapter, must still keep the reader's place.
    await savePosition(ME, 'sb1', 9, 500)
    expect((await positionsForShelf(ME, ['sb1'])).get('sb1')).toMatchObject({
      chapterTitle: null,
      remainingMs: null,
      chunkIndex: 9,
    })
  })
})
