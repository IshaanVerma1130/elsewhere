import { notesMarkdown, notesFilename, type MarkRow } from '@/lib/reader/marks-index'
import type { ExportMeta } from '@/lib/audio/export'
import { downloadNotesPdf, saveBlob } from './notes-pdf'

export type NotesFormat = 'pdf' | 'markdown'

/**
 * The one way notes leave the app, in either format: the Notes sheet's
 * Download and the Studio's Export both call this, so a reader gets the same
 * file from either place.
 */
export async function downloadNotes(rows: MarkRow[], meta: ExportMeta, format: NotesFormat): Promise<void> {
  if (format === 'pdf') return downloadNotesPdf(rows, meta)
  saveBlob(new Blob([notesMarkdown(rows, meta)], { type: 'text/markdown' }), notesFilename(meta))
}

const KEY = 'notes-format'

/** The format last chosen in this browser - PDF until the reader picks Markdown. */
export function storedNotesFormat(): NotesFormat {
  try {
    return localStorage.getItem(KEY) === 'markdown' ? 'markdown' : 'pdf'
  } catch {
    return 'pdf'
  }
}

export function storeNotesFormat(format: NotesFormat): void {
  try {
    localStorage.setItem(KEY, format)
  } catch {
    // Private window or blocked storage: the choice lasts for this visit only.
  }
}
