/*
 * Which chapters of a book the page holds in full.
 *
 * The book page used to ship every chapter - markup, structure, every
 * passage's text and sentence offsets - so a 768-passage book was 2.9 MB and
 * the reader could not hydrate until all of it had arrived. Now it ships the
 * chapters around the saved place, and the rest are fetched as the reader or
 * the narration comes near them (hooks/useLazyChapters.ts). What stays whole
 * is what the timeline and the contents need: the manifest, the chapter list
 * and each chapter's length.
 */

/** Chapters held on each side of the one in view. */
export const CHAPTER_REACH = 1

/** The chapters at, and within `reach` of, each of `centers`, in `order`. */
export function chapterWindow(
  order: readonly string[],
  centers: readonly (string | null | undefined)[],
  reach = CHAPTER_REACH,
): Set<string> {
  const held = new Set<string>()
  for (const center of centers) {
    const at = center ? order.indexOf(center) : -1
    if (at < 0) continue
    for (let i = Math.max(0, at - reach); i <= Math.min(order.length - 1, at + reach); i += 1) held.add(order[i])
  }
  return held
}

/**
 * The chapters the page ships whole.
 *
 * The window around the saved place; every chapter the reader has marked,
 * because the notes index slices its quotes from the text; and every chapter
 * with no text at all (a comic's pages), which are markup only and cost
 * nothing to send.
 */
export function chaptersShipped({
  order,
  chapterChars,
  savedChapterId,
  markedChapterIds,
}: {
  order: readonly string[]
  chapterChars: ReadonlyMap<string, number>
  savedChapterId: string | null
  markedChapterIds: Iterable<string>
}): Set<string> {
  const shipped = chapterWindow(order, [savedChapterId ?? order[0]])
  for (const id of markedChapterIds) shipped.add(id)
  for (const id of order) if ((chapterChars.get(id) ?? 0) === 0) shipped.add(id)
  return shipped
}
