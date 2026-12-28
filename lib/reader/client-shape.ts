import type { Chapter, Chunk } from '@/lib/db/schema'
import type { ReaderBlock, ReaderChapter, ReaderChunk } from '@/components/reader/ReaderPane'

/*
 * What a server page may hand to the reader.
 *
 * A database row satisfies ReaderChunk and ReaderChapter structurally, so
 * passing the row type-checks - and a server component serializes every
 * property of it into the page, not just the ones the type names. On a
 * 1341-chunk book that put normalizedText, the retry counters and the book
 * id of every chunk, and a second copy of every chapter's blocks, into a
 * 5.4 MB response. Copying the named fields is the only way to keep a
 * column added to the table later out of the page.
 */

export function toReaderChunk(c: Chunk): ReaderChunk {
  return {
    id: c.id,
    chapterId: c.chapterId,
    index: c.index,
    rawText: c.rawText,
    sentenceOffsets: c.sentenceOffsets,
    charStart: c.charStart,
    charEnd: c.charEnd,
  }
}

/** The chapter's markup travels with it; its blocks go separately, once, as blocksByChapter. */
export function toReaderChapter(c: Chapter): ReaderChapter {
  return { id: c.id, index: c.index, title: c.title, depth: c.depth, matter: c.matter, html: c.html }
}

/** A contents list needs the names and nesting, never a chapter's markup. */
export function toContentsChapter(c: Chapter): ReaderChapter {
  return { id: c.id, index: c.index, title: c.title, depth: c.depth, matter: c.matter }
}

/**
 * A chapter the page does not hold yet: its name and its length, so the
 * reader can keep its place in the scroll until the text arrives.
 */
export function toPendingChapter(c: Chapter, chars: number): ReaderChapter {
  return { ...toContentsChapter(c), pendingChars: chars }
}

/**
 * A chapter's blocks with each picture resolved to the id the serving route
 * answers to. A figure the book never shipped resolves to null and does not
 * render, rather than showing a broken image.
 */
export function withImageIds(blocks: Chapter['blocks'], imageIds: Map<string, string>): ReaderBlock[] {
  return blocks.map((block) => ({
    ...block,
    imageId: block.kind === 'figure' && block.href ? (imageIds.get(block.href) ?? null) : null,
  }))
}
