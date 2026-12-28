/**
 * The browser is never trusted to report what it holds (spec §8): whenever
 * a book opens, what this browser has in IndexedDB is checked against the
 * server's own list of renditions, and the two are reconciled into one of
 * seven states. Part 5's UI reads this to decide what the reader sees;
 * this module only classifies.
 */
export type Presence =
  | { kind: 'ok' }
  | { kind: 'no-audio' }
  | { kind: 'cloud' }
  | { kind: 'missing-here'; missing: number }
  | { kind: 'elsewhere'; label: string | null }
  /**
   * P5-7: `left` is null for a generate-to-cloud reservation - it covers
   * only the chunks THAT run asked for (maybe one chapter of a thousand-
   * chunk book), while this count is server-wide ("chunks with no rendition
   * at all"). The two agree by coincidence for a move-to-cloud reservation
   * (which really does carry every chunk the book has), so only that kind
   * gets a number.
   */
  | { kind: 'uploading'; label: string | null; left: number | null }
  | { kind: 'stale-here'; home: 'cloud' | 'device'; label: string | null }
  /** Part 4 I1: a moveToDevice download is in progress, on THIS browser, for this book. */
  | { kind: 'moving' }

/**
 * Pure by design: `useAudioPresence` (hooks/useAudioPresence.ts) does the
 * fetching and IndexedDB reads and hands the results here, so every branch
 * below is exercised without a DOM, a network or a store.
 *
 * `reservation` is `{ deviceId } | null`, not the brief's plain boolean -
 * R14b needs to know WHICH device holds the reservation to label an
 * 'uploading' book, and that is exactly the shape
 * `GET /api/books/[id]/renditions` already returns (R11c).
 */
export function presence(i: {
  home: 'cloud' | 'device' | null
  deviceId: string | null
  deviceLabel: string | null
  thisDevice: string
  server: { chunkId: string; voiceId: string; storageKey: string | null }[]
  held: { chunkId: string; voiceId: string }[]
  /** `kind` optional so every existing caller/test that never cared which
   * kind of reservation it was (only a move-to-cloud one, until P5-7)
   * keeps compiling and keeps its meaningful `left` count unmodified. */
  reservation: { kind?: string; deviceId: string } | null
  /** Part 4 I1: a moveToDevice download for this book is in progress on THIS browser - see BrowserAudioStore.markMoving's doc comment. */
  moving: boolean
  /**
   * Part 4 M11: passages this browser already holds locally, for this
   * book, that are still queued in its own outbox. A cloud book with these
   * outstanding is draining its own upload, not stale - `held.length > 0`
   * alone cannot tell the two apart, since both look like "audio sits here
   * that the server doesn't strictly need".
   */
  pendingUploads: number
}): Presence {
  const heldKeys = new Set(i.held.map((h) => `${h.chunkId}:${h.voiceId}`))
  const missing = i.server.filter((s) => !heldKeys.has(`${s.chunkId}:${s.voiceId}`)).length
  const left = i.server.filter((s) => !s.storageKey).length

  // R14b: the uploading device's label comes from the book's own recorded
  // label only when the reservation belongs to the device the book itself
  // records as home. That is always true for a device-home move-to-cloud
  // (only the home device may hold that reservation - see the
  // WrongDeviceError check in lib/storage/home.ts), so this reduces to the
  // brief's plain `i.deviceLabel` there. It is never true for a cloud book:
  // settleReservation clears audioDeviceId to null the moment a book
  // becomes cloud-home (lib/storage/quota.ts), so a cloud book mid
  // generate-to-cloud always falls through to "another browser" - there is
  // no per-book field left to name the generating device by.
  const uploaderLabel = () =>
    i.reservation && i.reservation.deviceId === i.deviceId ? i.deviceLabel : 'another browser'
  // P5-7: only a move-to-cloud reservation's `left` means "passages this
  // move still has to send" - a generate-to-cloud run's own left is
  // whatever chunks it was asked for, which this book-wide count is not.
  const uploadLeft = (r: { kind?: string }) => (r.kind === 'generate-to-cloud' ? null : left)

  if (i.home === null) return { kind: 'no-audio' }

  // Part 4 I1: mid-download, this browser's growing partial copy of a cloud
  // book must never read as 'stale-here' - that is the offer to FREE this
  // browser's copy, which here is the only copy currently being assembled.
  // Checked ahead of both branches below: only a cloud book being pulled
  // down (moveToDevice's starting home, before the flip) ever has this
  // marker set, so it never changes anything for a device-home book.
  if (i.moving) return { kind: 'moving' }

  if (i.home === 'cloud') {
    if (i.reservation && i.reservation.deviceId !== i.thisDevice) {
      return { kind: 'uploading', label: uploaderLabel(), left: uploadLeft(i.reservation) }
    }
    // M11: passages held here that are still queued to upload are this
    // browser's own in-flight contribution to the cloud copy, not a
    // leftover from before the book became cloud-home.
    if (i.pendingUploads > 0) return { kind: 'cloud' }
    return i.held.length > 0 && !i.reservation
      ? { kind: 'stale-here', home: 'cloud', label: null }
      : { kind: 'cloud' }
  }

  // Part 4 I2, item 1 (mirrors the cloud branch above): a reservation from
  // ANOTHER device reads as 'uploading' before the claimed/unclaimed branch
  // below ever runs. This matters most for an UNCLAIMED book (deviceId
  // still null) that a different browser has just started moving to the
  // cloud: renditionsSummary (lib/storage/home.ts) reads the book row and
  // the reservation row as two separate, unlocked SELECTs, so a caller can
  // observe the reservation that reserve() just committed (I2, item 2)
  // before it observes that SAME transaction's claim of audioDeviceId.
  // Without this check first, that window would read as this browser's own
  // unclaimed book (missing-here/ok) rather than someone else's move in
  // progress.
  if (i.reservation && i.reservation.deviceId !== i.thisDevice) {
    return { kind: 'uploading', label: uploaderLabel(), left: uploadLeft(i.reservation) }
  }

  // R14a: a device-home book with deviceId === null is UNCLAIMED - the
  // first browser to open it claims it (lib/storage/home.ts), so it is
  // never 'elsewhere' or 'stale-here'. Judged the same way a book already
  // claimed by THIS device is: against what this browser holds.
  const claimedElsewhere = i.deviceId !== null && i.deviceId !== i.thisDevice
  if (claimedElsewhere) {
    return i.held.length > 0
      ? { kind: 'stale-here', home: 'device', label: i.deviceLabel }
      : { kind: 'elsewhere', label: i.deviceLabel }
  }

  return missing > 0 ? { kind: 'missing-here', missing } : { kind: 'ok' }
}
