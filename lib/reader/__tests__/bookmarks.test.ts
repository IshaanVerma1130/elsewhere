import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { addBookmark, deleteBookmark, listBookmarks } from '../bookmarks'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

const ME = 'bm-me'
const OTHER = 'bm-other'
const ids = [ME, OTHER]

async function seed(userId: string, bookId: string, chunkId: string) {
  await db.insert(schema.books).values({ id: bookId, userId, title: bookId, sourceFilename: 'b.epub', status: 'ready' })
  await db.insert(schema.chapters).values({
    id: `${bookId}-ch`, bookId, index: 0, title: 'One', charStart: 0, charEnd: 40, matter: 'body',
  })
  await db.insert(schema.chunks).values({
    id: chunkId, bookId, chapterId: `${bookId}-ch`, index: 0,
    rawText: 'The quick brown fox jumps over it.', wordCount: 7,
    charStart: 0, charEnd: 34, status: 'ready', sentenceOffsets: [],
  })
}

beforeEach(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, ids))
  await db.insert(schema.users).values(ids.map((id) => ({ id, email: `${id}@example.com` })))
  await seed(ME, 'bmb1', 'bmk1')
  await seed(OTHER, 'bmb2', 'bmk2')
})

afterAll(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, ids))
})

describe('bookmarking a passage', () => {
  it('keeps as many as the reader likes in one book', async () => {
    await addBookmark(ME, { chunkId: 'bmk1', start: 0 })
    await addBookmark(ME, { chunkId: 'bmk1', start: 10 })
    expect(await listBookmarks(ME, 'bmb1')).toHaveLength(2)
  })

  it('answers 404, never 403, for a passage or a bookmark that is somebody else\'s', async () => {
    // A 403 would confirm the row exists.
    await expect(addBookmark(ME, { chunkId: 'bmk2', start: 0 })).rejects.toBeInstanceOf(NotFoundError)
    const theirs = await addBookmark(OTHER, { chunkId: 'bmk2', start: 0 })
    await expect(deleteBookmark(ME, theirs.id)).rejects.toBeInstanceOf(NotFoundError)
    expect(await listBookmarks(OTHER, 'bmb2')).toHaveLength(1)
  })

  it('refuses a spot outside its passage', async () => {
    await expect(addBookmark(ME, { chunkId: 'bmk1', start: 999 })).rejects.toBeInstanceOf(ValidationError)
  })
})
