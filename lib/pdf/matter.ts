import { isBackTitle, isFrontTitle } from '@/lib/epub/parse'

/**
 * Which of a PDF's pages are the book's opening and closing apparatus.
 *
 * A PDF's chapters come from its outline, and a PDF with none gets runs of
 * ten pages. Neither names a copyright page or an index, so the title rules
 * that keep apparatus out of narration (lib/epub/parse.ts) have nothing to
 * read: a 280-page book with no outline narrated its cover, its praise, its
 * contents and 25 pages of index. The pages themselves say what they are,
 * so they are judged one at a time and the book is cut where they stop.
 */

/** Only this many pages are ever taken from the front or the back. */
const MAX_EDGE_PAGES = 40
/** A page with this little text is a title page, a half title or a blank. */
const SPARSE_CHARS = 500

type PageKind = 'front' | 'back' | 'sparse' | 'prose'

/** Dot leaders, or a number closing most lines: a contents list. */
function looksLikeContents(lines: string[]): boolean {
  if (lines.length < 6) return false
  const numbered = lines.filter((l) => l.length < 140 && (/\.{3,}\s*\S*\d+$/.test(l) || /\s\d{1,4}$/.test(l)))
  return numbered.length >= lines.length * 0.6
}

/**
 * An index: entries that end in page numbers, or a page in which numbers
 * stand where prose has words. Index entries run together into one
 * paragraph, so counting lines alone misses most of its pages.
 */
function looksLikeIndex(lines: string[]): boolean {
  if (lines.length >= 6) {
    const entries = lines.filter((l) => /(,|\s)\s*\d+([–-]\d+)?(,\s*\d+([–-]\d+)?)*$/.test(l))
    if (entries.length >= lines.length * 0.6) return true
  }
  const tokens = lines.join(' ').split(/\s+/).filter(Boolean)
  if (tokens.length < 60) return false
  const numbers = tokens.filter((t) => /^\(?\d+(n\.?\d+)?([–-]\d+)?[,;)]*$/.test(t))
  return numbers.length >= tokens.length * 0.15
}

export function pageKind(paragraphs: { text: string }[]): PageKind {
  const lines = paragraphs.map((p) => p.text.trim()).filter(Boolean)
  const chars = lines.reduce((sum, l) => sum + l.length, 0)
  const head = lines[0] ?? ''
  const short = head.length <= 60
  if (short && isBackTitle(head) && !isFrontTitle(head)) return 'back'
  if (looksLikeIndex(lines)) return 'back'
  if (short && isFrontTitle(head)) return 'front'
  if (looksLikeContents(lines)) return 'front'
  if (chars < 2500 && /©|all rights reserved|\bisbn\b/i.test(lines.join(' '))) return 'front'
  // Last, not first: a copyright page or a dedication is short and says so.
  return chars < SPARSE_CHARS ? 'sparse' : 'prose'
}

/**
 * The last page of the opening apparatus, or 0 when there is none.
 *
 * Runs from page 1 over front pages and sparse ones (a title page has next
 * to nothing on it) and ends at the last page that is plainly front matter;
 * a sparse page after that is left with the book, since it is as likely a
 * chapter's opening page as a blank.
 */
export function frontPages(kinds: PageKind[]): number {
  let last = 0
  for (let i = 0; i < Math.min(kinds.length, MAX_EDGE_PAGES); i += 1) {
    if (kinds[i] === 'front') last = i + 1
    else if (kinds[i] !== 'sparse') break
  }
  // Leave the book something to be: apparatus is a run at the ends.
  return last > kinds.length * 0.4 ? 0 : last
}

/** The first page of the closing apparatus, or `kinds.length + 1` when there is none. */
export function backPagesFrom(kinds: PageKind[], after: number): number {
  let first = kinds.length + 1
  const floor = Math.max(after, kinds.length - MAX_EDGE_PAGES)
  for (let i = kinds.length - 1; i >= floor; i -= 1) {
    // A copyright page or a list of credits closes a book as readily as it opens one.
    if (kinds[i] === 'back' || kinds[i] === 'front') first = i + 1
    else if (kinds[i] !== 'sparse') break
  }
  return kinds.length + 1 - first > kinds.length * 0.4 ? kinds.length + 1 : first
}
