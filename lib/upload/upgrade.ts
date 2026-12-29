import { openBook } from '@/lib/book/open'
import { bookFormat, bookSizeProblem } from '@/lib/book/formats'
import { putImage } from '@/lib/upload/client'

/**
 * Upgrade formatting, the browser's half (the server's is
 * lib/book/upgrade.ts): the file is opened exactly as an upload opens it,
 * but no book is made. Its chapters go to the server, which attaches their
 * markup only if they chunk to the very passages the book already has.
 */

export type UpgradeResult = { ok: true } | { ok: false; message: string }

/** Said whenever the file is not this book's text, whatever the detail. */
export const DIFFERENT_TEXT =
  "This file's text differs from the book you have — your audio and notes are kept as they are."

export async function upgradeFromFile(
  bookId: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<UpgradeResult> {
  const format = bookFormat(file)
  if (format === 'pdf' || format === 'cbz') {
    return { ok: false, message: 'A PDF or a comic has no formatting to bring in. Choose the book’s EPUB, MOBI or FB2 file.' }
  }

  const tooLarge = bookSizeProblem(file)
  if (tooLarge) return { ok: false, message: tooLarge }

  let book: Awaited<ReturnType<typeof openBook>>
  try {
    book = await openBook(file, (done, total) => onProgress?.(total > 0 ? done / total : 0))
  } catch {
    return { ok: false, message: 'This file could not be opened as a book. Nothing was changed.' }
  }

  const body = JSON.stringify({
    css: book.css ?? null,
    chapters: book.chapters.map(({ index, title, text, blocks, html }) => ({ index, title, text, blocks, html })),
  })
  const gzipped = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).blob()

  let response: Response
  try {
    response = await fetch(`/api/books/${bookId}/formatting`, {
      method: 'POST',
      headers: { 'content-type': 'application/gzip' },
      body: gzipped,
    })
  } catch {
    return { ok: false, message: 'Could not reach the server. Nothing was changed.' }
  }
  const outcome = (await response.json().catch(() => null)) as
    | { ok: true; images: string[] }
    | { ok: false; reason: 'format' | 'chapters' | 'text' }
    | { error: string }
    | null
  if (!response.ok || !outcome || !('ok' in outcome)) {
    return { ok: false, message: 'The upgrade did not go through. Nothing was changed.' }
  }
  if (!outcome.ok) {
    return {
      ok: false,
      message:
        outcome.reason === 'format' ? 'This book keeps its pages as they are; there is no formatting to upgrade.' : DIFFERENT_TEXT,
    }
  }

  // Pictures the markup shows that the old upload never stored. Best
  // effort, as at upload: a missing plate is not worth undoing the rest.
  const have = new Set(outcome.images)
  for (const image of book.images) {
    if (!have.has(image.href)) await putImage(bookId, image, false)
  }
  return { ok: true }
}
