/**
 * Whether a page brought back by Back or Forward is out of date.
 *
 * Next restores those from its client cache without asking the server, so
 * the Library reached by Back still lacked a book just added in the Store,
 * and still showed audio just deleted in the Studio. This remembers when
 * each page was last shown and when the app last changed anything, and a
 * restored page that predates a change is refreshed. Keyed by path: the
 * query is the page's own state, not different data.
 */
export function createFreshness(now: () => number = () => performance.now()) {
  const shownAt = new Map<string, number>()
  let changedAt = Number.NEGATIVE_INFINITY

  return {
    /** The app wrote something: a book, its audio, a mark, a reading position. */
    changed() {
      changedAt = now()
    },
    /** `path` is on screen with current data. */
    shown(path: string) {
      shownAt.set(path, now())
    },
    /** `path` was just restored from the cache: true when it must be fetched again. Counts as shown. */
    restoredNeedsRefresh(path: string): boolean {
      const last = shownAt.get(path)
      shownAt.set(path, now())
      // Same instant counts as stale: a write sent as the page arrived.
      return last === undefined || changedAt >= last
    },
  }
}
