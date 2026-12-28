/**
 * Where this tab has been inside the app, for the running head's Back.
 *
 * `history.back()` alone cannot be offered blind: a reader who opened a
 * book from a bookmark has no page behind them in this app, and Back would
 * take them off it entirely. So the app keeps its own short trail of the
 * pages it has shown, and Back goes to the previous one when there is one
 * and to the Library when there is not.
 *
 * Kept in sessionStorage so a reload does not forget the way back.
 */
const KEY = 'nav-trail'
const MAX = 20

function read(): string[] {
  try {
    const raw = sessionStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

function write(trail: string[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(trail.slice(-MAX)))
  } catch {
    // Blocked storage: the trail lives for this page only, which is fine.
  }
}

/** Record that `path` is now showing. Returning to the previous page pops. */
export function visit(path: string) {
  const trail = read()
  if (trail[trail.length - 1] === path) return
  if (trail[trail.length - 2] === path) trail.pop()
  else trail.push(path)
  write(trail)
}

/** The page before this one, if this tab came from somewhere in the app. */
export function previous(): string | null {
  const trail = read()
  return trail.length >= 2 ? trail[trail.length - 2] : null
}

/** Which page this is, as the id the Back control's label is looked up by. */
export function pageKey(path: string): 'library' | 'book' | 'store' | 'settings' | 'account' | 'logs' | 'sample' | 'home' | 'last' {
  if (path === '/library') return 'library'
  if (path.startsWith('/books/')) return 'book'
  if (path === '/store') return 'store'
  if (path.startsWith('/store/book/')) return 'book'
  if (path === '/settings') return 'settings'
  if (path === '/account') return 'account'
  if (path === '/logs') return 'logs'
  if (path === '/try') return 'sample'
  if (path === '/') return 'home'
  return 'last'
}
