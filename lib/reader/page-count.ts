/**
 * The page indicator's numbers: "47 of 340".
 *
 * Only the chapter on screen is laid out, so only its pages can be counted
 * exactly. Every other chapter is estimated from the characters-per-page
 * the reader is seeing now, and each starts on a fresh page, as a printed
 * chapter does. The estimate is taken once per layout (type size, measure,
 * view) rather than per chapter, so the total holds steady while reading
 * and recounts only when the type changes.
 */

import { cleanPageLabel, samePageLabel } from '@/lib/book/page-labels'

export type OutlineChapter = {
  id: string
  /** The chapter's place in the contents, which links and #chapter-N use. */
  index: number
  title: string
  /** Characters of text: the chapter's length, as the narration counts it. */
  chars: number
  /** Its headings, by offset into its text, for the scrubber's label. */
  headings: { at: number; text: string }[]
  /** A PDF's printed pages that begin in this chapter, by label and offset: absent from other books. */
  pages?: { label: string; at: number }[]
}

/** Where a printed page begins, by the label a reader typed; null when the book has no such page. */
export function placeOfLabel(chapters: OutlineChapter[], typed: string): { chapter: OutlineChapter; at: number } | null {
  if (!cleanPageLabel(typed)) return null
  for (const chapter of chapters) {
    const page = chapter.pages?.find((p) => samePageLabel(p.label, typed))
    if (page) return { chapter, at: page.at }
  }
  return null
}

/** A chapter's printed pages from its blocks, as the outline carries them; nothing for a book without. */
export function printedPages(blocks: { start: number; pages?: string[] }[]): { pages: { label: string; at: number }[] } | Record<string, never> {
  const pages = blocks.flatMap((b) => (b.pages ?? []).map((label) => ({ label, at: b.start })))
  return pages.length > 0 ? { pages } : {}
}

/** Whether the book has printed pages to go to. */
export const hasPrintedPages = (chapters: OutlineChapter[]): boolean => chapters.some((c) => (c.pages?.length ?? 0) > 0)

const estimate = (chars: number, perPage: number) => Math.max(1, Math.ceil(chars / Math.max(1, perPage)))

export function pageIndicator(
  chapters: OutlineChapter[],
  current: { chapterId: string; page: number; pages: number },
  perPage: number,
): { page: number; total: number } {
  let before = 0
  let after = 0
  let seen = false
  for (const c of chapters) {
    if (c.id === current.chapterId) {
      seen = true
      continue
    }
    if (seen) after += estimate(c.chars, perPage)
    else before += estimate(c.chars, perPage)
  }
  const pages = Math.max(1, current.pages)
  return { page: before + Math.min(Math.max(1, current.page), pages), total: before + pages + after }
}

/**
 * Where page `page` of `total` falls, for the scrubber: the chapter, an
 * offset into its text, and the nearest heading at or before it. The
 * inverse of pageIndicator over the same estimate.
 */
export function placeOfPage(
  chapters: OutlineChapter[],
  page: number,
  perPage: number,
): { chapter: OutlineChapter; at: number; heading: string | null } | null {
  let start = 1
  for (const c of chapters) {
    const n = estimate(c.chars, perPage)
    if (page < start + n || c === chapters[chapters.length - 1]) {
      const fraction = Math.min(1, Math.max(0, (page - start) / n))
      const at = Math.floor(fraction * c.chars)
      let heading: string | null = null
      for (const h of c.headings) if (h.at <= at) heading = h.text
      return { chapter: c, at, heading }
    }
    start += n
  }
  return null
}
