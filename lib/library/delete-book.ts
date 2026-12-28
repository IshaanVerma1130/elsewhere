import { usePlayerStore } from '@/stores/playerStore'
import { openAudioStore } from '@/lib/audio/browser-store'
import { clientLog } from '@/lib/log/client'
import { downloads } from '@/lib/gutenberg/downloads'
import type { DeleteOutcome } from './delete-many'

export const DELETE_FAILED_MESSAGE = 'This book could not be deleted. Nothing has been removed.'

/**
 * Every step of deleting one book, in order, without any UI: the server's
 * rows, then this browser's audio, then the player if it holds the book.
 * The book page, a shelf card and Select all come through here, so they
 * cannot drift into three different behaviours.
 */
export async function deleteBookEverywhere(bookId: string): Promise<DeleteOutcome> {
  try {
    const res = await fetch(`/api/books/${bookId}`, { method: 'DELETE' })
    if (!res.ok) return { ok: false, message: DELETE_FAILED_MESSAGE }

    // The server cascade cannot reach audio held in this browser. Done only
    // after the server has agreed, so a refused delete never destroys the
    // one copy of a four-hour render. Best effort: a book whose rows are
    // already gone must not be left undeletable by a storage error.
    try {
      const store = await openAudioStore()
      await store?.deleteBook(bookId)
    } catch (err) {
      clientLog({
        level: 'warn',
        event: 'book.localAudio.delete.failed',
        bookId,
        err: {
          name: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
        },
      })
    }

    // A deleted book cannot stay in the transport: its bar would go on
    // offering to play passages that no longer exist.
    if (usePlayerStore.getState().book?.bookId === bookId) usePlayerStore.getState().unloadBook()

    // A Store add of this book is finished history now, not "In your Library".
    downloads().forgetBook(bookId)

    clientLog({ level: 'info', event: 'book.deleted', bookId })
    return { ok: true }
  } catch (err) {
    clientLog({
      level: 'error',
      event: 'book.delete.failed',
      bookId,
      err: {
        name: err instanceof Error ? err.name : 'Error',
        message: err instanceof Error ? err.message : String(err),
      },
    })
    return { ok: false, message: DELETE_FAILED_MESSAGE }
  }
}
