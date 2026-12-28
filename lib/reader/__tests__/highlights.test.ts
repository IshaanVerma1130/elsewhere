import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { addMark, deleteMark, listMarks, updateMark } from '../highlights'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

const ME = 'mark-me'
const OTHER = 'mark-other'
const ids = [ME, OTHER]

async function seed(userId: string, bookId: string, chunkId: string) {
  await db.insert(schema.books).values({
    id: bookId, userId, title: bookId, sourceFilename: 'b.epub', status: 'ready',
  })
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
  await seed(ME, 'mb1', 'mk1')
  await seed(OTHER, 'mb2', 'mk2')
})

afterAll(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, ids))
})

describe('marking a passage', () => {
  it('refuses a chunk belonging to somebody else, as if it were not there', async () => {
    // A chunkId is the only thing the client sends that names another
    // account's data, so ownership is checked on the join - and answers
    // 404, never 403.
    await expect(
      addMark(ME, { chunkId: 'mk2', start: 0, end: 5, colour: 'yellow', style: 'highlight' }),
    ).rejects.toBeInstanceOf(NotFoundError)
    expect(await listMarks(OTHER, 'mb2')).toHaveLength(0)
  })

  it('refuses a range that covers nothing', async () => {
    for (const [start, end] of [[5, 5], [9, 4]]) {
      await expect(
        addMark(ME, { chunkId: 'mk1', start, end, colour: 'yellow', style: 'highlight' }),
      ).rejects.toBeInstanceOf(ValidationError)
    }
  })

  it('tells clearing a note apart from leaving it alone', async () => {
    // Absent means "do not touch"; present-and-null means the reader
    // deleted it. Collapsing the two loses notes on a colour change.
    const mark = await addMark(ME, {
      chunkId: 'mk1', start: 4, end: 9, colour: 'yellow', style: 'highlight', note: 'worth keeping',
    })

    const recoloured = await updateMark(ME, mark.id, { colour: 'green' })
    expect(recoloured.note).toBe('worth keeping')
    expect(recoloured.colour).toBe('green')

    const cleared = await updateMark(ME, mark.id, { note: null })
    expect(cleared.note).toBeNull()
  })

  it('will not let one account edit or delete another\'s mark', async () => {
    const mine = await addMark(ME, {
      chunkId: 'mk1', start: 0, end: 3, colour: 'blue', style: 'underline',
    })
    await expect(updateMark(OTHER, mine.id, { colour: 'pink' })).rejects.toBeInstanceOf(NotFoundError)
    await expect(deleteMark(OTHER, mine.id)).rejects.toBeInstanceOf(NotFoundError)
    expect(await listMarks(ME, 'mb1')).toHaveLength(1)
  })
})
