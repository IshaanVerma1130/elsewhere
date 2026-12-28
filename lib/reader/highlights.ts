import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { books, chunks, highlights, type MarkColour, type MarkStyle } from '@/lib/db/schema'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ValidationError } from '@/lib/api/validation'

export const MARK_COLOURS: MarkColour[] = ['yellow', 'green', 'blue', 'pink', 'purple']
export const MARK_STYLES: MarkStyle[] = ['highlight', 'underline', 'both']

/** Long enough for a thought, short enough not to be a document. */
const MAX_NOTE = 2000

export type NewMark = {
  chunkId: string
  start: number
  end: number
  colour: MarkColour
  style: MarkStyle
  note?: string | null
}

/** Every mark in one book, oldest first so later ones lie on top. */
export async function listMarks(userId: string, bookId: string) {
  return db
    .select()
    .from(highlights)
    .where(and(eq(highlights.userId, userId), eq(highlights.bookId, bookId)))
    .orderBy(asc(highlights.createdAt))
}

/**
 * Record a mark.
 *
 * The chunk is looked up rather than trusted, both to find the book it
 * belongs to and because a chunkId is the only thing the client sends
 * that names somebody else's data. Ownership is checked on the JOIN, so
 * another account's chunk is a 404 rather than a mark filed against it.
 */
export async function addMark(userId: string, input: NewMark) {
  if (!Number.isInteger(input.start) || !Number.isInteger(input.end) || input.end <= input.start) {
    throw new ValidationError('A mark must cover at least one character')
  }
  if (!MARK_COLOURS.includes(input.colour)) throw new ValidationError('Unknown colour')
  if (!MARK_STYLES.includes(input.style)) throw new ValidationError('Unknown style')

  const [owned] = await db
    .select({ bookId: chunks.bookId, length: chunks.charEnd })
    .from(chunks)
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(chunks.id, input.chunkId), eq(books.userId, userId)))
    .limit(1)
  if (!owned) throw new NotFoundError('Chunk not found')

  const [row] = await db
    .insert(highlights)
    .values({
      userId,
      bookId: owned.bookId,
      chunkId: input.chunkId,
      start: input.start,
      end: input.end,
      colour: input.colour,
      style: input.style,
      note: input.note?.slice(0, MAX_NOTE) ?? null,
    })
    .returning()
  return row
}

/** True when a note says something: whitespace alone is a note the reader has not written. */
export function hasNote(note: string | null | undefined): note is string {
  return !!note && note.trim() !== ''
}

/**
 * Whether this reader's mark already carries a note. Read before an update
 * so the funnel can tell "added a note" from "edited one"; false for a mark
 * that is not theirs, which updateMark then answers with its own 404.
 */
export async function markHasNote(userId: string, markId: string): Promise<boolean> {
  const [row] = await db
    .select({ note: highlights.note })
    .from(highlights)
    .where(and(eq(highlights.id, markId), eq(highlights.userId, userId)))
    .limit(1)
  return hasNote(row?.note)
}

/** Change a mark's colour, its style, or what the reader said about it. */
export async function updateMark(
  userId: string,
  markId: string,
  patch: { colour?: MarkColour; style?: MarkStyle; note?: string | null },
) {
  if (patch.colour && !MARK_COLOURS.includes(patch.colour)) {
    throw new ValidationError('Unknown colour')
  }
  if (patch.style && !MARK_STYLES.includes(patch.style)) throw new ValidationError('Unknown style')

  const updated = await db
    .update(highlights)
    .set({
      ...(patch.colour ? { colour: patch.colour } : {}),
      ...(patch.style ? { style: patch.style } : {}),
      // Distinguishes "clear the note" from "leave it alone": undefined
      // is absent from the patch, null is the reader deleting it.
      ...(patch.note !== undefined ? { note: patch.note?.slice(0, MAX_NOTE) ?? null } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(highlights.id, markId), eq(highlights.userId, userId)))
    .returning()
  if (updated.length === 0) throw new NotFoundError('Mark not found')
  return updated[0]
}

export async function deleteMark(userId: string, markId: string): Promise<void> {
  const gone = await db
    .delete(highlights)
    .where(and(eq(highlights.id, markId), eq(highlights.userId, userId)))
    .returning({ id: highlights.id })
  if (gone.length === 0) throw new NotFoundError('Mark not found')
}

/** Marks for several books at once, for the account export. */
export async function marksForBooks(userId: string, bookIds: string[]) {
  if (bookIds.length === 0) return []
  return db
    .select()
    .from(highlights)
    .where(and(eq(highlights.userId, userId), inArray(highlights.bookId, bookIds)))
    .orderBy(asc(highlights.createdAt))
}
