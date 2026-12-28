/**
 * A printed page's label as the book and the reader both name it.
 *
 * A PDF's page labels are free text ("xii", "47", "A-3", "C 1"); here they
 * are made fit to ride in a target's key (lib/epub/parse.ts PAGE_TARGET),
 * which has no room for a path's or an id's characters. What a reader types
 * goes through the same function, so "A.3" finds "A-3".
 */
export function cleanPageLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^(page|pages|pg|p)\.?\s*(?=\S)/i, '')
    .replace(/[./#:\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16)
}

/** Whether two labels name one page: case does not matter. */
export const samePageLabel = (a: string, b: string): boolean => cleanPageLabel(a).toLowerCase() === cleanPageLabel(b).toLowerCase()
