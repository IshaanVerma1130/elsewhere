// Apart from cleanup-notice.ts, which reads the database: the banner is a
// client component and must not pull the server's imports into the browser.

/** What the library banner says was removed: titles, and whether the account is a Member again. */
export type CleanupNotice = { deletedBooks: string[]; clearedAudio: string[]; member: boolean }

const books = (n: number) => (n === 1 ? '1 book' : `${n} books`)

/**
 * The banner's sentence: plural-correct, a zero clause left out, and worded
 * for the account as it is now. Someone who has since resubscribed is not
 * "back on Free", so for them it is their earlier membership that ended.
 */
export function cleanupMessage({ deletedBooks, clearedAudio, member }: CleanupNotice): string {
  const clauses: string[] = []
  if (deletedBooks.length > 0) clauses.push(`${books(deletedBooks.length)} ${deletedBooks.length === 1 ? 'was' : 'were'} removed`)
  if (clearedAudio.length > 0) {
    const n = clearedAudio.length
    clauses.push(`${n === 1 ? '1 book’s' : `${n} books’`} cloud audio was cleared`)
  }
  const opening = member ? 'Your earlier membership ended, so' : 'Your membership ended, so this account is back on Free.'
  return `${opening} ${clauses.join(' and ')}.`
}

/** Up to five titles, then "and N more". */
export function listTitles(titles: string[], max = 5): string {
  const clean = titles.map((t) => t.replace(/\s+/g, ' ').trim())
  if (clean.length <= max) return clean.join(', ')
  return `${clean.slice(0, max).join(', ')} and ${clean.length - max} more`
}
