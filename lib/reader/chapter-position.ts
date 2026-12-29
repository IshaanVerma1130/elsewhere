/** Where a chapter begins, in chunk indices. */
export type ChapterStart = { startIndex: number; chapterId: string; title: string }

/**
 * The chapter a chunk index falls in.
 *
 * Starts rather than a title per chunk: a 1105-chunk book would otherwise
 * ship 1105 mostly-repeated strings to the client to render one line.
 *
 * Shared by the running head and the contents list because they answer the
 * same question, and two copies of this lookup would eventually disagree -
 * the head naming one chapter while the sidebar highlights another is worse
 * than neither doing it.
 *
 * Indices are not contiguous and do not start at zero: front matter is
 * numbered but never narrated, so this book's body begins at 27. Hence a
 * scan for the last start at or below the index, rather than any arithmetic
 * on it.
 */
export function chapterAt(starts: ChapterStart[], chunkIndex: number): ChapterStart | null {
  let found: ChapterStart | null = null
  for (const start of starts) {
    if (start.startIndex > chunkIndex) break
    found = start
  }
  // Before the first chapter begins - a position saved in front matter, or
  // the zero a book carries before it has ever been opened - the reader is
  // at the top of the book, which is the first chapter.
  return found ?? starts[0] ?? null
}

/**
 * The chapter at a line across the text: the last whose top has reached it.
 *
 * `sections` are the chapters' tops in document order, in viewport
 * coordinates. Above them all is the opening of the book - front matter,
 * the narration strip - which comes before the first chapter, so it
 * answers with the first.
 */
export function chapterAtLine(
  sections: { chapterId: string; top: number }[],
  line: number,
): string | null {
  let found = sections[0]?.chapterId ?? null
  for (const s of sections) {
    if (s.top > line) break
    found = s.chapterId
  }
  return found
}
