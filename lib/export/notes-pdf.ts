import type { MarkRow } from '@/lib/reader/marks-index'
import type { ExportMeta } from '@/lib/audio/export'
import { exportFilename } from '@/lib/audio/export'

/**
 * The mark colours on paper. Always the light-theme values from
 * app/globals.css, whatever theme the reader exported from: a PDF is
 * printed or read on white, and the dark-theme washes are near-black.
 * `wash` is the highlight behind the words, `line` the underline and the
 * entry's edge bar - the darker of the two, so the colour still reads
 * when the page is printed in black and white.
 */
export const MARK_PAPER: Record<MarkRow['colour'], { wash: string; line: string }> = {
  yellow: { wash: '#f7e6a8', line: '#b98900' },
  green: { wash: '#cfe6c4', line: '#3f8f57' },
  blue: { wash: '#c9dcf0', line: '#2f6fb5' },
  pink: { wash: '#f2ccd6', line: '#c2537a' },
  purple: { wash: '#ddd0ec', line: '#7a5bbf' },
}

export type NotesPdfEntry = {
  id: string
  /** The running head's text for the chapter, number prefix and all. Empty for a mark before the first chapter. */
  chapter: string
  /** Matches how the mark is drawn in the book: a wash, an underline, or both. */
  label: 'Highlight' | 'Underline'
  /** The whole selection, never abbreviated. */
  text: string
  wash: string | null
  underline: string | null
  bar: string
  /** Absent rather than empty: the Note line is omitted when there is none. */
  note: string | null
}

export type NotesPdfModel = {
  title: string
  author: string | null
  /** As printed in the header, e.g. "7 October 2026". */
  exportedOn: string
  count: string
  entries: NotesPdfEntry[]
}

/**
 * Rows to what the PDF prints: one block per mark, in reading order, in
 * the owner's format -
 *
 *   Chapter: 23. MOVING AVERAGE CONVERGENCE-DIVERGENCE
 *   Highlight: "Crossovers of the MACD … bulls dominate the market"
 *   Note: see later
 *
 * Pure, so the format is tested without rendering a PDF; the renderer
 * (notes-pdf-render.tsx) only lays this out.
 */
export function notesPdfModel(rows: MarkRow[], meta: ExportMeta, now: Date): NotesPdfModel {
  return {
    title: meta.title,
    author: meta.author,
    exportedOn: now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
    count: `${rows.length.toLocaleString('en-GB')} ${rows.length === 1 ? 'mark' : 'marks'}`,
    entries: rows.map((r) => {
      const paper = MARK_PAPER[r.colour] ?? MARK_PAPER.yellow
      const washed = r.style !== 'underline'
      const ruled = r.style !== 'highlight'
      const note = r.note?.trim() ? r.note.trim() : null
      return {
        id: r.id,
        chapter: r.chapterTitle,
        label: washed ? 'Highlight' : 'Underline',
        text: r.text.trim(),
        wash: washed ? paper.wash : null,
        underline: ruled ? paper.line : null,
        bar: paper.line,
        note,
      }
    }),
  }
}

/** The audio export's slug rule, not a second one. */
export function notesPdfFilename(meta: ExportMeta): string {
  return exportFilename(meta).replace(/\.m4b$/, '-notes.pdf')
}

/** The embedded faces, from public/fonts - TTF, since a PDF cannot embed WOFF2. */
const FONT_FILES = {
  literata: '/fonts/literata-400.ttf',
  literataSemibold: '/fonts/literata-600.ttf',
  archivo: '/fonts/archivo-600.ttf',
} as const

/**
 * Builds the PDF and hands it to the browser as a download.
 *
 * The renderer (pdf-lib and fontkit) is loaded here, on the press, through
 * a dynamic import, and the fonts are fetched at the same moment: neither
 * is anything a reader who never exports should download, and keeping the
 * import out of every module the page loads is what keeps it out of the
 * shared chunks.
 */
export async function downloadNotesPdf(rows: MarkRow[], meta: ExportMeta): Promise<void> {
  const fetchFont = async (path: string) => {
    const res = await fetch(path)
    if (!res.ok) throw new Error(`Font ${path} answered ${res.status}`)
    return res.arrayBuffer()
  }
  const [{ renderNotesPdf }, literata, literataSemibold, archivo] = await Promise.all([
    import('./notes-pdf-render'),
    fetchFont(FONT_FILES.literata),
    fetchFont(FONT_FILES.literataSemibold),
    fetchFont(FONT_FILES.archivo),
  ])
  const bytes = await renderNotesPdf(notesPdfModel(rows, meta, new Date()), { literata, literataSemibold, archivo })
  saveBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), notesPdfFilename(meta))
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
  } finally {
    // Deferred, not immediate: a.click() hands the URL to the browser's
    // download machinery, which on some engines reads it after this tick.
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
