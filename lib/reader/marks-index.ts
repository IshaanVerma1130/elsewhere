import type { ReaderChunk, ReaderMark } from '@/components/reader/ReaderPane'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { markGroups } from '@/lib/reader/mark-groups'
import { exportFilename } from '@/lib/audio/export'
import type { ExportMeta } from '@/lib/audio/export'

export type MarkRow = {
  id: string
  chunkIndex: number
  start: number
  chapterTitle: string
  text: string
  note: string | null
  colour: ReaderMark['colour']
  style: ReaderMark['style']
}

/**
 * Every selection, in the order the book reads: one row each, however many
 * passages it was stored across (see markGroups).
 *
 * A mark stores offsets, not words; the words are sliced from the passage.
 */
export function marksIndex(
  marks: ReaderMark[],
  chunks: ReaderChunk[],
  starts: ChapterStart[],
): MarkRow[] {
  const byId = new Map(chunks.map((c) => [c.id, c]))
  return markGroups(marks, chunks).map((group) => {
    const first = group[0]
    const chunk = byId.get(first.chunkId)!
    return {
      id: first.id,
      chunkIndex: chunk.index,
      start: first.start,
      chapterTitle: chapterAt(starts, chunk.index)?.title ?? '',
      text: group.map((m) => byId.get(m.chunkId)!.rawText.slice(m.start, m.end).trim()).join(' '),
      note: group.map((m) => m.note).filter((n) => n?.trim()).join('\n\n') || null,
      colour: first.colour,
      style: first.style,
    }
  })
}

/**
 * Escapes a line-initial Markdown block marker (heading, blockquote, bullet
 * or numbered list, thematic break or setext underline, code fence) so a
 * quoted passage that happens to start with one - "1. …", "- …", a "* * *"
 * scene break - renders as the reader's literal text instead of turning
 * into a heading, a rule or a new list inside the quote, or opening a fence
 * that swallows the rest of it. Inline emphasis, links and backticks
 * elsewhere in the line are the book's own text and stay verbatim.
 */
function escapeLeadingMarker(line: string): string {
  return line
    .replace(/\r$/, '')
    // A line of three or more -, * or _ (spaces allowed): a rule, or the
    // underline that turns the quoted line above it into a heading. The
    // bullet rule below catches "- - -" but not "---".
    .replace(/^([-*_])(?=(?:[ \t]*\1){2,}[ \t]*$)/, '\\$1')
    .replace(/^(`{3,}|~{3,})/, (fence) => `\\${fence}`)
    .replace(/^(#{1,6})(?=\s)/, '\\$1')
    .replace(/^>/, '\\>')
    .replace(/^([-+*])(?=\s)/, '\\$1')
    .replace(/^(\d+)([.)])(?=\s)/, '$1\\$2')
}

/** Markdown for pasting into someone's own notes. Nothing they did not ask for. */
export function notesMarkdown(rows: MarkRow[], meta: ExportMeta): string {
  const out = [meta.author ? `# ${meta.title} — ${meta.author}` : `# ${meta.title}`, '']
  let chapter: string | null = null
  for (const r of rows) {
    if (r.chapterTitle !== chapter) {
      chapter = r.chapterTitle
      if (chapter) out.push(`## ${chapter}`, '')
    }
    out.push(r.text.split('\n').map((line) => `> ${escapeLeadingMarker(line)}`).join('\n'), '')
    if (r.note) out.push(r.note, '')
  }
  return out.join('\n')
}

/** The audio export's rule, not a second slug rule. */
export function notesFilename(meta: ExportMeta): string {
  return exportFilename(meta).replace(/\.m4b$/, '-notes.md')
}
