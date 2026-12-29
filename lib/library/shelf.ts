/**
 * The Library's tabs and sorts, as pure functions over what the page
 * already has, so the page stays a renderer and the rules are testable.
 */
/** All first and by default: the shelf opens on every book, not a filtered slice of it. */
export type LibraryTab = 'all' | 'want' | 'finished'
export type LibrarySort = 'recent' | 'added' | 'title' | 'author'
export type ShelfBook = {
  id: string
  title: string
  author: string | null
  /** ISO dates. */
  createdAt: string
  finishedAt: string | null
  /** The saved position's updatedAt, or null when there is no position. */
  readAt: string | null
}

const TABS = new Set<LibraryTab>(['all', 'want', 'finished'])
const SORTS = new Set<LibrarySort>(['recent', 'added', 'title', 'author'])

/** Finished wins; then a saved place past the start (positionsForShelf drops the very start); else not started. */
export function tabOf(b: ShelfBook): 'reading' | 'not-started' | 'finished' {
  if (b.finishedAt) return 'finished'
  return b.readAt ? 'reading' : 'not-started'
}

/** An old link to a dropped tab (Reading, Not started) lands on All. */
export function parseLibraryParams(p: URLSearchParams): { tab: LibraryTab; sort: LibrarySort } {
  const tab = p.get('tab') as LibraryTab | null
  const sort = p.get('sort') as LibrarySort | null
  return { tab: tab && TABS.has(tab) ? tab : 'all', sort: sort && SORTS.has(sort) ? sort : 'recent' }
}

/** Missing values sort last. */
const byText = (a: string | null, b: string | null) =>
  (a ?? '￿').localeCompare(b ?? '￿', undefined, { sensitivity: 'base' })

export function shelfView(books: ShelfBook[], tab: LibraryTab, sort: LibrarySort, search: string): ShelfBook[] {
  const needle = search.trim().toLowerCase()
  const kept = books.filter(
    (x) =>
      (tab === 'all' || (tab === 'finished' && tabOf(x) === 'finished')) &&
      (!needle || x.title.toLowerCase().includes(needle) || (x.author ?? '').toLowerCase().includes(needle)),
  )
  const recent = (x: ShelfBook) => x.readAt ?? x.createdAt
  return [...kept].sort((a, b) => {
    switch (sort) {
      case 'recent':
        return recent(b).localeCompare(recent(a))
      case 'added':
        return b.createdAt.localeCompare(a.createdAt)
      case 'title':
        return byText(a.title, b.title)
      case 'author':
        return byText(a.author, b.author) || byText(a.title, b.title)
    }
  })
}
