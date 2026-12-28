/**
 * What each kind of route may be asked for, per IP.
 *
 * Sized to be invisible in honest use and boring for an abuser. The
 * generation loop is ABSENT on purpose — see the test, and §5 of the
 * design. `/api/auth/*` is absent too: Auth.js polls the session
 * endpoint on its own schedule, and limiting it breaks sign-in rather
 * than abuse.
 */
export const CLASSES = {
  /**
   * Uploading books: the expensive writes. One call carries a whole
   * book's chapters.
   *
   * 120, not 60, because the library page accepts several EPUBs in one
   * drop and uploads them one after another. A budget sized for exactly
   * one book makes the second one fail, and a failed ingest call deletes
   * the book it was building.
   */
  ingest: { limit: 120, windowSeconds: 60 },
  /*
   * Images are NOT limited, and that is a decision, not an omission.
   *
   * `lib/upload/client.ts` posts one request per picture, and how many
   * a book has is a property of the EPUB rather than anything the
   * reader chose - the one real book measured in
   * docs/performance-2026-09-22.md carries 90. Counting those against
   * any per-minute budget punishes someone for the book they own, and
   * the punishment was severe: a 429 here was swallowed silently and
   * the 429 on the following `finalize` deleted the whole upload.
   *
   * Nothing is left unbounded by leaving them out. How much a user can
   * store is capped by LIMIT_BOOKS and the character cap, each request
   * is capped by MAX_IMAGE_BYTES, the route requires a session, and an
   * image must attach to a book the caller already owns.
   */
  /**
   * "Find free books": search, covers and EPUB downloads, which this server
   * fetches from elsewhere on the caller's behalf. A dialog's worth of
   * results is up to 32 cover requests at once, and a resumed download is
   * one request per retry, so this is sized for those rather than for one
   * request per action.
   */
  gutenberg: { limit: 120, windowSeconds: 60 },
  /** Client error reports. Spammable, and each one writes. */
  logs: { limit: 60, windowSeconds: 60 },
  /** Feedback mail. Each one is an email in the operator's inbox. */
  feedback: { limit: 5, windowSeconds: 600 },
  /** Scans everything an account owns. */
  export: { limit: 5, windowSeconds: 300 },
  /**
   * `/api/health`, which is public and unauthenticated. It sits outside
   * `withRoute` (see the route), so the route calls `consume` itself.
   */
  health: { limit: 60, windowSeconds: 60 },
} as const

export type LimitClass = keyof typeof CLASSES
