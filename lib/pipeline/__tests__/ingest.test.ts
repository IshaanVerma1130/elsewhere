import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { inArray, eq } from 'drizzle-orm'
import { getFileStorage } from '@/lib/adapters'

// getAdapters().storage is null on a browser-storage deployment. These tests
// are about server-side deletion, so they require a real one - asserted here
// rather than with a non-null assertion at each use, so a misconfigured test
// environment says what is wrong instead of throwing on a null property.
async function serverStorage() {
  const { storage } = await import('@/lib/adapters').then((m) => m.getAdapters())
  if (!storage) throw new Error('these tests require a server-side storage backend')
  return storage
}


const TEST_DB = process.env.DATABASE_URL_TEST
// Requires Postgres. Start one with:
//   docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
//   createdb audiobook_test  (or: psql -c 'create database audiobook_test')
// then: DATABASE_URL=$DATABASE_URL_TEST npx drizzle-kit migrate

describe.skipIf(!TEST_DB)('ingest', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('../ingest')
  let userId: string
  // Rows this file creates, tracked so cleanup only ever touches its own
  // fixtures. This test file shares one physical Postgres database with
  // other integration-test files (see vitest.config.ts); a blanket
  // `db.delete(schema.users)` here would race with any other DB test file's
  // in-flight rows. Deleting users by id is sufficient — books, chapters,
  // and chunks all cascade from `users` via `ON DELETE CASCADE` foreign keys
  // (see lib/db/schema.ts).
  let createdUserIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('../ingest')
  })

  async function createTestUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  beforeEach(async () => {
    createdUserIds = []
    userId = await createTestUser()
  })

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
    }
  })

  it('creates a book in the uploaded state', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: 'Ada',
      sourceFilename: 'tale.epub',
    })
    const books = await ingest.listBooks(userId)
    expect(books).toHaveLength(1)
    expect(books[0].id).toBe(bookId)
    expect(books[0].status).toBe('uploaded')
  })

  // The default voice moved from Ryan to HFC (male), then to Joe. Moving the
  // provider's fallback instead would have hidden every book already narrated
  // in Ryan without the voice ever being picked: its audio is keyed by Ryan's id.
  it('starts a new book in the reader’s default voice, else Joe, saved on the book', async () => {
    const was = process.env.TTS_PROVIDER
    process.env.TTS_PROVIDER = 'kokoro'
    try {
      const { id } = await ingest.createBook(userId, { title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub' })
      const [row] = await db.select({ voiceId: schema.books.voiceId }).from(schema.books).where(eq(schema.books.id, id))
      expect(row.voiceId).toBe('en_US-joe-medium')

      // A reader who chose a default in Settings gets theirs instead.
      await db.insert(schema.userSettings).values({ userId, defaultVoice: 'en_GB-alba-medium' })
      const second = await ingest.createBook(userId, { title: 'B Tale', author: 'Ada', sourceFilename: 'b.epub' })
      const [mine] = await db.select({ voiceId: schema.books.voiceId }).from(schema.books).where(eq(schema.books.id, second.id))
      expect(mine.voiceId).toBe('en_GB-alba-medium')
    } finally {
      if (was === undefined) delete process.env.TTS_PROVIDER
      else process.env.TTS_PROVIDER = was
    }
  })

  it('refuses the same file twice for one reader, but not across readers', async () => {
    const hash = 'a'.repeat(64)
    const first = await ingest.createBook(userId, {
      title: 'A Tale',
      author: 'Ada',
      sourceFilename: 'tale.epub',
      contentHash: hash,
    })
    // On the shelf, not mid-upload: an unfinished upload of the same file is
    // continued instead (see the resume test below).
    await ingest.finalizeBook(userId, first.id)
    await expect(
      ingest.createBook(userId, { title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub', contentHash: hash }),
    ).rejects.toMatchObject({ name: 'DuplicateBookError', book: { id: first.id, title: 'A Tale' } })

    // At the book limit the answer is still "already on your shelf", not
    // the limit message: the re-upload was never going to add a book.
    process.env.LIMIT_BOOKS = '1'
    try {
      await expect(
        ingest.createBook(userId, { title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub', contentHash: hash }),
      ).rejects.toMatchObject({ name: 'DuplicateBookError' })
    } finally {
      delete process.env.LIMIT_BOOKS
    }

    // Another reader's identical file is not a duplicate, and must not
    // reveal that the first reader has it.
    const other = await createTestUser()
    await expect(
      ingest.createBook(other, { title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub', contentHash: hash }),
    ).resolves.toMatchObject({ similar: null })
  })

  it('flags a same-title-and-author book without refusing it', async () => {
    const first = await ingest.createBook(userId, {
      title: 'Dune',
      author: 'Frank Herbert',
      sourceFilename: 'dune.epub',
      contentHash: '1'.repeat(64),
    })
    const second = await ingest.createBook(userId, {
      title: ' dune ',
      author: 'frank herbert',
      sourceFilename: 'dune-2.epub',
      contentHash: '2'.repeat(64),
    })
    expect(second.id).not.toBe(first.id)
    expect(second.similar).toEqual({ id: first.id, title: 'Dune' })
  })

  it('persists chapters and chunks', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    const result = await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence. Second sentence.' },
      { index: 1, title: 'Two', text: 'Third sentence.' },
    ])
    expect(result.chapters).toBe(2)
    expect(result.chunks).toBeGreaterThanOrEqual(2)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(content?.chunks.every((c) => c.status === 'pending')).toBe(true)
  })

  it('reports chunk and chapter counts as themselves, not chunks times chapters', async () => {
    // listBooks leftJoins both chunks and chapters onto books, which
    // multiplies the rows - every chunk row is repeated once per chapter
    // row. Without count(distinct ...), a plain count(chunks.id) comes
    // back as chunks * chapters: a real 1306-chunk, 87-chapter book in
    // this app's own dev database reported 113,622 instead of 1306. Two
    // chapters and three chunks is enough to catch the multiplication -
    // a broken chunkCount would report 6 (3 chunks x 2 chapters) here.
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    // Long enough to cross chunkText's 250-word max on its own, so this
    // one chapter alone produces two chunks; the second chapter's text
    // stays under the limit and produces exactly one. Two chapters,
    // three chunks total - not equal, so a cartesian product is visible
    // in either count.
    const longChapter = Array.from({ length: 260 }, (_, i) => `Filler${i}.`).join(' ')
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: longChapter },
      { index: 1, title: 'Two', text: 'A short second chapter.' },
    ])

    const [book] = await ingest.listBooks(userId)
    expect(book.chapterCount).toBe(2)
    expect(book.chunkCount).toBe(3)
  })

  it('excludes front matter from chapterCount, matching the contents list', async () => {
    // getBookWithContent strips matter === 'front' from the chapters it
    // hands to ChapterNav (lib/pipeline/ingest.ts, ~line 425), so the shelf
    // must strip the same rows or it disagrees with the book's own contents
    // list - a real dev-database book showed 87 on the shelf against 86 in
    // its contents. addChapters defaults matter to 'body', so front matter
    // must be requested explicitly.
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'Cover', text: 'Front matter.', matter: 'front' },
      { index: 1, title: 'One', text: 'A body chapter.', matter: 'body' },
      { index: 2, title: 'Two', text: 'Another body chapter.', matter: 'body' },
    ])

    const [book] = await ingest.listBooks(userId)
    expect(book.chapterCount).toBe(2)
  })

  it('numbers chunks sequentially across batches', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence.' },
    ])
    await ingest.addChapters(userId, bookId, [
      { index: 1, title: 'Two', text: 'Second sentence.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chunks.map((c) => c.index)).toEqual([0, 1])
  })

  it('keeps a figure caption on the page but out of the narration', async () => {
    // Read aloud, "Fig 4.11 Narrow Spread Candle, Low Volume" landed
    // mid-paragraph wherever the print layout had set it. It is cut into a
    // passage of its own, which is displayed and never spoken.
    const parts = ['It takes effort to move a market.', 'Fig 4.11 Narrow Spread Candle, Low Volume', 'Fig 4.11 is an example of low volume.']
    const text = parts.join('\n\n')
    let at = 0
    const blocks = parts.map((p) => {
      const block = { kind: 'p' as const, start: at, end: at + p.length, marks: [] }
      at += p.length + 2
      return block
    })
    blocks[1].marks = [{ start: 0, end: 8, kind: 'strong' }] as never
    const { id: bookId } = await ingest.createBook(userId, { title: 'Volume', author: null, sourceFilename: 'v.epub' })
    await ingest.addChapters(userId, bookId, [{ index: 0, title: 'Four', text, blocks }])

    const content = await ingest.getBookWithContent(userId, bookId)
    const caption = content!.chunks.find((c) => c.rawText === parts[1])
    expect(caption).toBeDefined()
    expect(content!.narratedChunkIds).not.toContain(caption!.id)
    // The prose either side is still spoken, the paragraph that names the
    // figure included.
    expect(content!.narratedChunkIds).toHaveLength(content!.chunks.length - 1)
  })

  it('keeps a code listing on the page, as printed, but out of the narration', async () => {
    const parts = ['Run this:', 'for i in range(3): print(i)', 'It prints three lines.']
    const text = parts.join('\n\n')
    const listing = 'for i in range(3):\n    print(i)'
    let at = 0
    const blocks = parts.map((p, i) => {
      const block = { kind: (i === 1 ? 'code' : 'p') as 'code' | 'p', start: at, end: at + p.length, marks: [], ...(i === 1 ? { code: listing } : {}) }
      at += p.length + 2
      return block
    })
    const { id: bookId } = await ingest.createBook(userId, { title: 'Code', author: null, sourceFilename: 'c.epub' })
    await ingest.addChapters(userId, bookId, [{ index: 0, title: 'One', text, blocks }])

    const content = await ingest.getBookWithContent(userId, bookId)
    const code = content!.chunks.find((c) => c.rawText === parts[1])
    expect(code).toBeDefined()
    expect(content!.narratedChunkIds).not.toContain(code!.id)
    expect(content!.narratedChunkIds).toHaveLength(content!.chunks.length - 1)
    expect(content!.chapters[0].blocks.find((b) => b.kind === 'code')?.code).toBe(listing)
  })

  it('shows a table on the page but keeps it out of the narration', async () => {
    const parts = ['The table below.', 'Buyer Seller A B', 'After the table.']
    const text = parts.join('\n\n')
    let at = 0
    const table = { rows: [{ cells: [{ text: 'Buyer', header: true }, { text: 'Seller', header: true }] }, { cells: [{ text: 'A' }, { text: 'B' }] }] }
    const blocks = parts.map((p, i) => {
      const block = { kind: (i === 1 ? 'table' : 'p') as 'table' | 'p', start: at, end: at + p.length, marks: [], ...(i === 1 ? { table } : {}) }
      at += p.length + 2
      return block
    })
    const { id: bookId } = await ingest.createBook(userId, { title: 'Tables', author: null, sourceFilename: 't.epub' })
    await ingest.addChapters(userId, bookId, [{ index: 0, title: 'One', text, blocks }])
    const content = await ingest.getBookWithContent(userId, bookId)
    const grid = content!.chunks.find((c) => c.rawText === parts[1])
    expect(content!.narratedChunkIds).not.toContain(grid!.id)
    expect(content!.chapters[0].blocks.find((b) => b.kind === 'table')?.table).toEqual(table)
  })

  it('applies cleanup before chunking', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'A claim [12] follows. See https://example.com now.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chunks[0].rawText).not.toContain('[12]')
    // The address stays. Deleting it here took a link the author wrote out
    // of the page the reader sees; how it should SOUND is the normalizer's
    // question, and it answers it with "example dot com".
    expect(content?.chunks[0].rawText).toContain('https://example.com')
  })

  it('marks the book ready on finalize', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    const books = await ingest.listBooks(userId)
    expect(books[0].status).toBe('ready')
  })

  it('rolls back the whole batch when one chapter insert fails, and allows a clean retry', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })

    // Second chapter reuses index 0, violating chapters_book_index_uq
    // (bookId, index) after the first chapter has already been inserted
    // inside the same transaction.
    await expect(
      ingest.addChapters(userId, bookId, [
        { index: 0, title: 'One', text: 'First sentence.' },
        { index: 0, title: 'Duplicate index', text: 'Second sentence.' },
      ]),
    ).rejects.toThrow()

    const afterFailure = await ingest.getBookWithContent(userId, bookId)
    expect(afterFailure?.chapters).toHaveLength(0)
    expect(afterFailure?.chunks).toHaveLength(0)

    // Retrying the same call with corrected indices must succeed cleanly,
    // proving the failed attempt left no partial state behind.
    const result = await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence.' },
      { index: 1, title: 'Two', text: 'Second sentence.' },
    ])
    expect(result.chapters).toBe(2)

    const afterRetry = await ingest.getBookWithContent(userId, bookId)
    expect(afterRetry?.chapters).toHaveLength(2)
    expect(afterRetry?.chunks.length).toBeGreaterThanOrEqual(2)
  })

  it('a chapter batch sent twice after a lost answer stores it once, and the unfinished book is resumable', async () => {
    // A deploy swaps the container mid-upload: the batch committed, the
    // answer never arrived, the browser sent it again. That used to fail on
    // chapters_book_index_uq and, with the book then deleted, cost the reader
    // the whole upload. The same file uploaded again would also have been
    // refused as "already on your shelf" while the half-built book still sat
    // there.
    const input = { title: 'A Tale', author: null, sourceFilename: 'tale.epub', contentHash: 'h-resume' }
    const { id: bookId } = await ingest.createBook(userId, input)
    const batch = [{ index: 0, title: 'One', text: 'First sentence.' }]
    await ingest.addChapters(userId, bookId, batch)
    await ingest.addChapters(userId, bookId, batch)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chapters).toHaveLength(1)

    const again = await ingest.createBook(userId, input)
    expect(again).toMatchObject({ id: bookId, resumed: true, have: [0] })

    // Once ready it is a plain duplicate again.
    await ingest.finalizeBook(userId, bookId, 1)
    await expect(ingest.createBook(userId, input)).rejects.toThrow(/already on your shelf/i)
  })

  it('refuses to mark a book ready when fewer chapters arrived than the browser parsed', async () => {
    const { id: bookId } = await ingest.createBook(userId, { title: 'A Tale', author: null, sourceFilename: 'tale.epub' })
    await ingest.addChapters(userId, bookId, [{ index: 0, title: 'One', text: 'First sentence.' }])
    await expect(ingest.finalizeBook(userId, bookId, 2)).rejects.toThrow(/incomplete/i)
    expect((await ingest.listBooks(userId))[0].status).toBe('parsing')
  })

  it('refuses to touch another user’s book', async () => {
    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    const other = await createTestUser()

    await expect(
      ingest.addChapters(other, bookId, [
        { index: 0, title: 'One', text: 'Text.' },
      ]),
    ).rejects.toThrow(/not found/i)
    await expect(
      ingest.addChapters(other, bookId, [
        { index: 0, title: 'One', text: 'Text.' },
      ]),
    ).rejects.toThrow(ingest.NotFoundError)
    await expect(ingest.finalizeBook(other, bookId)).rejects.toThrow(
      ingest.NotFoundError,
    )
    expect(await ingest.getBookWithContent(other, bookId)).toBeNull()
  })

  it('throws a typed NotFoundError, not just a message, for a missing/foreign book', async () => {
    const other = await createTestUser()

    const { id: bookId } = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })

    try {
      await ingest.addChapters(other, bookId, [
        { index: 0, title: 'One', text: 'Text.' },
      ])
      expect.unreachable('expected addChapters to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(ingest.NotFoundError)
      expect((err as Error).name).toBe('NotFoundError')
    }

    try {
      await ingest.finalizeBook(other, bookId)
      expect.unreachable('expected finalizeBook to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(ingest.NotFoundError)
      expect((err as Error).name).toBe('NotFoundError')
    }
  })

  describe('deleteBook and the audio it leaves behind', () => {
    // The rows cascaded and the files did not. ~80MB a book at 64kbps for
    // 448 chunks, freed as zero bytes - and unreachable afterwards, because
    // canUserAccessKey answers from the rows that just went away. Nothing
    // bounded it across re-uploads, so on a Pi the disk fills for no visible
    // reason. LocalAudioStorage.delete existed the whole time with no caller.
    async function bookWithAudio(): Promise<{ bookId: string; keys: string[] }> {
      const { id: bookId } = await ingest.createBook(userId, {
        title: 'With Audio',
        author: null,
        sourceFilename: 'a.epub',
      })
      await ingest.addChapters(userId, bookId, [
        { index: 0, title: 'One', text: 'A sentence of prose. And another one here.' },
      ])
      const chunkRows = await db
        .select({ id: schema.chunks.id })
        .from(schema.chunks)
        .where(eq(schema.chunks.bookId, bookId))
      expect(chunkRows.length).toBeGreaterThan(0)

      const keys: string[] = []
      const storage = await serverStorage()
      for (const chunk of chunkRows) {
        const key = `renditions/test/voice-x/${chunk.id}.mp3`
        await storage.put(key, new Uint8Array([0xff, 0xfb, 0x00, 0x00]), 'audio/mpeg')
        await db.insert(schema.audioRenditions).values({
          chunkId: chunk.id,
          providerId: 'test',
          voiceId: 'voice-x',
          storageKey: key,
          durationMs: 1000,
        })
        keys.push(key)
      }
      return { bookId, keys }
    }

    it('removes the stored audio, not just the rows', async () => {
      const { bookId, keys } = await bookWithAudio()
      const storage = await serverStorage()
      for (const key of keys) expect(await storage.exists(key)).toBe(true)

      await ingest.deleteBook(userId, bookId)

      for (const key of keys) expect(await storage.exists(key)).toBe(false)
      expect(await ingest.listBooks(userId)).toHaveLength(0)
    })

    it('touches only the deleted book\'s audio', async () => {
      const keep = await bookWithAudio()
      const drop = await bookWithAudio()
      const storage = await serverStorage()

      await ingest.deleteBook(userId, drop.bookId)

      for (const key of drop.keys) expect(await storage.exists(key)).toBe(false)
      for (const key of keep.keys) expect(await storage.exists(key)).toBe(true)

      // Clean up the survivor's files so this test leaves nothing behind.
      await ingest.deleteBook(userId, keep.bookId)
    })

    it('still deletes the book when a file cannot be removed', async () => {
      // A single failed unlink must not leave the user unable to remove a
      // book - the row deletion has already happened by then anyway.
      const { bookId, keys } = await bookWithAudio()
      const storage = await serverStorage()
      // Remove one file out from under it, so its unlink has nothing to find.
      await storage.delete(keys[0])

      await expect(ingest.deleteBook(userId, bookId)).resolves.toBeUndefined()
      expect(await ingest.listBooks(userId)).toHaveLength(0)
      for (const key of keys) expect(await storage.exists(key)).toBe(false)
    })

    it('deletes a book that never had any audio', async () => {
      const { id: bookId } = await ingest.createBook(userId, {
        title: 'No Audio',
        author: null,
        sourceFilename: 'b.epub',
      })
      await expect(ingest.deleteBook(userId, bookId)).resolves.toBeUndefined()
      expect(await ingest.listBooks(userId)).toHaveLength(0)
    })
  })

  describe('book images', () => {
    const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

    // A second owner, so "not yours" is tested against a real user rather
    // than an id that simply does not exist - those are different failures
    // and only one of them is the interesting one.
    let otherUserId: string
    beforeEach(async () => {
      otherUserId = await createTestUser()
    })

    async function bookWithCover() {
      const { id: bookId } = await ingest.createBook(userId, {
        title: 'Illustrated',
        author: null,
        sourceFilename: 'i.epub',
      })
      await ingest.addBookImage(userId, bookId, {
        href: 'OEBPS/cover.png',
        mediaType: 'image/png',
        bytes: png(),
        isCover: true,
      })
      return bookId
    }

    it('stores a picture and gives its bytes back intact', async () => {
      const bookId = await bookWithCover()
      const covers = await ingest.coverIdsForBooks(userId, [bookId])
      const image = await ingest.getBookImage(userId, covers.get(bookId)!)
      expect(image?.mediaType).toBe('image/png')
      // Bytes live on disk, addressed by the row's storageKey.
      expect(new Uint8Array(await getFileStorage().get(image!.storageKey!))).toEqual(png())
    })

    it('stores one row per picture however often it is sent', async () => {
      // An EPUB can reference one file from a dozen chapters, and a retried
      // upload must not multiply the one cost this design exists to keep small.
      const bookId = await bookWithCover()
      await ingest.addBookImage(userId, bookId, {
        href: 'OEBPS/cover.png',
        mediaType: 'image/png',
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]),
        isCover: true,
      })
      const rows = await db
        .select()
        .from(schema.bookImages)
        .where(eq(schema.bookImages.bookId, bookId))
      expect(rows).toHaveLength(1)
      // And the newest bytes win, so a re-upload repairs a truncated one.
      expect(rows[0].byteLength).toBe(5)
    })

    it('hides another user\'s picture as though it did not exist', async () => {
      const bookId = await bookWithCover()
      const covers = await ingest.coverIdsForBooks(userId, [bookId])
      expect(await ingest.getBookImage(otherUserId, covers.get(bookId)!)).toBeNull()
    })

    it('never reports another user\'s covers', async () => {
      const bookId = await bookWithCover()
      expect(await ingest.coverIdsForBooks(otherUserId, [bookId])).toEqual(new Map())
    })

    it('refuses to store a picture on a book that is not yours', async () => {
      const bookId = await bookWithCover()
      await expect(
        ingest.addBookImage(otherUserId, bookId, {
          href: 'x.png',
          mediaType: 'image/png',
          bytes: png(),
        }),
      ).rejects.toBeInstanceOf(ingest.NotFoundError)
    })

    it('refuses something that is not an image', async () => {
      const bookId = await bookWithCover()
      await expect(
        ingest.addBookImage(userId, bookId, {
          href: 'evil.svg',
          mediaType: 'application/xhtml+xml',
          bytes: png(),
        }),
      ).rejects.toThrow(/media type/i)
    })

    it('leaves a book with no cover out of the lookup rather than guessing one', async () => {
      const { id: bookId } = await ingest.createBook(userId, {
        title: 'Plain',
        author: null,
        sourceFilename: 'p.epub',
      })
      await ingest.addBookImage(userId, bookId, {
        href: 'fig1.png',
        mediaType: 'image/png',
        bytes: png(),
      })
      expect(await ingest.coverIdsForBooks(userId, [bookId])).toEqual(new Map())
    })

    it('goes when the book goes', async () => {
      const bookId = await bookWithCover()
      await ingest.deleteBook(userId, bookId)
      const rows = await db
        .select()
        .from(schema.bookImages)
        .where(eq(schema.bookImages.bookId, bookId))
      expect(rows).toHaveLength(0)
    })
  })

})
