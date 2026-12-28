import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import * as ingest from '../ingest'
import { deleteAccount, exportAccount } from '../account'
import { getAdapters } from '@/lib/adapters'

/** The configured server storage, or a failure that says so plainly. */
async function serverStorage() {
  const { storage } = getAdapters()
  if (!storage) throw new Error('these tests need a server-storage deployment')
  return storage
}

const ME = 'account-me'
const OTHER = 'account-other'
const ids = [ME, OTHER]

beforeEach(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, ids))
  await db.insert(schema.users).values(ids.map((id) => ({ id, email: `${id}@example.com` })))
})

afterAll(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, ids))
})

/** A book with real bytes on disk, so deletion can be observed rather than assumed. */
async function bookWithAudio(userId: string, title: string) {
  const { id: bookId } = await ingest.createBook(userId, { title, author: null, sourceFilename: 'a.epub' })
  await ingest.addChapters(userId, bookId, [
    { index: 0, title: 'One', text: 'A sentence of prose. And another one here.' },
  ])
  const rows = await db
    .select({ id: schema.chunks.id })
    .from(schema.chunks)
    .where(eq(schema.chunks.bookId, bookId))

  const storage = await serverStorage()
  const keys: string[] = []
  for (const c of rows) {
    const key = `renditions/acct/v/${c.id}.mp3`
    await storage.put(key, new Uint8Array([0xff, 0xfb, 0, 0]), 'audio/mpeg')
    await db.insert(schema.audioRenditions).values({
      chunkId: c.id, providerId: 'acct', voiceId: 'v', storageKey: key, durationMs: 1000,
    })
    keys.push(key)
  }
  return { bookId, keys }
}

describe('ending an account', () => {
  it('frees the audio, not only the rows, and leaves other accounts alone', async () => {
    // The cascade would take the rows and strand the files - ~80MB a book
    // named only by rows that no longer exist. So deletion goes through
    // deleteBook per book rather than letting the foreign key do it.
    const mine = await bookWithAudio(ME, 'Mine')
    const theirs = await bookWithAudio(OTHER, 'Theirs')
    const storage = await serverStorage()

    await deleteAccount(ME)

    for (const k of mine.keys) expect(await storage.exists(k), k).toBe(false)
    expect(await db.select().from(schema.users).where(eq(schema.users.id, ME))).toHaveLength(0)

    for (const k of theirs.keys) expect(await storage.exists(k), k).toBe(true)
    expect(await ingest.listBooks(OTHER)).toHaveLength(1)

    await ingest.deleteBook(OTHER, theirs.bookId)
  })
})

describe('exporting an account', () => {
  it('carries the text, and only this account\'s', async () => {
    // An export that omits the thing the service mostly stores is not an
    // export; and it must not become a way to read somebody else's shelf.
    await ingest.createBook(ME, { title: 'Mine', author: 'A', sourceFilename: 'm.epub' })
    const [mineRow] = await ingest.listBooks(ME)
    await ingest.addChapters(ME, mineRow.id, [
      { index: 0, title: 'One', text: 'The quick brown fox jumped over it.' },
    ])
    await ingest.createBook(OTHER, { title: 'Theirs', author: null, sourceFilename: 't.epub' })

    const out = await exportAccount(ME)

    expect(out.books.map((b) => b.title)).toEqual(['Mine'])
    expect(out.books[0].text).toContain('quick brown fox')
    expect(out.account.email).toBe(`${ME}@example.com`)
  })
})
