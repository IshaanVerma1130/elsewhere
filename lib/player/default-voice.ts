import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, books, chunks, userSettings } from '@/lib/db/schema'
import { BROWSER_VOICES, renditionProviderId } from '@/lib/adapters/tts/engines'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'
import { NEW_BOOK_PIPER_VOICE, PIPER_VOICES, defaultPiperVoiceForLanguage } from '@/lib/adapters/tts/piper-voices'

/** Whether a voice can be someone's default: one the browser catalogue offers for new audio. */
export function isDefaultableVoice(voiceId: string): boolean {
  return BROWSER_VOICES.some((v) => v.id === voiceId)
}

/**
 * The voice this reader wants new books in, or null for the app's own.
 *
 * Only a voice still in the catalogue counts: a default saved before a
 * voice was dropped would otherwise hand a new book an id no engine can
 * speak. Never throws - a failed read is the app's default, not a broken
 * upload.
 */
export async function defaultVoiceFor(userId: string): Promise<string | null> {
  try {
    const [row] = await db
      .select({ voice: userSettings.defaultVoice })
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1)
    return row?.voice && isDefaultableVoice(row.voice) ? row.voice : null
  } catch {
    return null
  }
}

export async function saveDefaultVoice(userId: string, voiceId: string): Promise<void> {
  await db
    .insert(userSettings)
    .values({ userId, defaultVoice: voiceId })
    .onConflictDoUpdate({ target: userSettings.userId, set: { defaultVoice: voiceId } })
}

/**
 * Whether any audio exists for this book, in any voice, wherever it is kept.
 *
 * Every rendition has a row, even one whose bytes live only in a browser,
 * so no row means nothing anywhere would be stranded by reading the book
 * in another voice.
 */
export async function bookHasAnyAudio(userId: string, bookId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: audioRenditions.id })
    .from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(chunks.bookId, bookId), eq(books.userId, userId)))
    .limit(1)
  return Boolean(row)
}

/**
 * The voice for a book that has none saved: one from before voices were
 * stored with the book.
 *
 * Its audio, if any, is keyed by the provider's default, so that is where
 * it keeps reading. One with no audio in any voice has nothing to strand,
 * so it takes the reader's own default, else the app's for a new book (the
 * old default, Ryan, is retired and cannot be generated in) - saved on the
 * book there and then,
 * so the audio it goes on to make is looked up under that voice for good.
 */
export async function unsavedBookVoice(userId: string, bookId: string, deploymentId: string): Promise<string> {
  const fallback = defaultVoiceForProvider(deploymentId)
  if (deploymentId !== 'kokoro') return fallback
  const mine = (await defaultVoiceFor(userId)) ?? NEW_BOOK_PIPER_VOICE
  if (mine === fallback) return fallback
  try {
    if (await bookHasAnyAudio(userId, bookId)) return fallback
    // Only while still unsaved, so a voice picked meanwhile is never overwritten.
    await db
      .update(books)
      .set({ ttsProviderId: renditionProviderId(deploymentId, mine), voiceId: mine, updatedAt: new Date() })
      .where(and(eq(books.id, bookId), eq(books.userId, userId), isNull(books.voiceId)))
    return mine
  } catch {
    return fallback
  }
}

/**
 * A book with no audio yet is read in a voice that speaks its language: one
 * in another language (a German book that took the app's English default) is
 * swapped for the language's own, saved on the book there and then, so the
 * audio it goes on to make is looked up under that voice for good.
 *
 * Left alone: a book with audio in any voice (nothing is ever re-keyed, see
 * audio-survives-updates), a voice that is not one of the offered Piper
 * voices, a language the product has no voice for, and a book whose voice
 * changed meanwhile.
 */
export async function voiceForLanguage(
  userId: string,
  bookId: string,
  voiceId: string,
  language: string | null,
): Promise<string> {
  const family = PIPER_VOICES.find((v) => v.id === voiceId)?.family
  const wanted = language ? defaultPiperVoiceForLanguage(language) : null
  if (!family || !language || family === language || !wanted) return voiceId
  try {
    if (await bookHasAnyAudio(userId, bookId)) return voiceId
    const moved = await db
      .update(books)
      .set({ ttsProviderId: renditionProviderId('kokoro', wanted), voiceId: wanted, updatedAt: new Date() })
      .where(and(eq(books.id, bookId), eq(books.userId, userId), eq(books.voiceId, voiceId)))
      .returning({ id: books.id })
    return moved.length > 0 ? wanted : voiceId
  } catch {
    return voiceId
  }
}
