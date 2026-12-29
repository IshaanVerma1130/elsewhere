/**
 * Whether a generation run for a book is alive in this browser, any tab.
 *
 * The run's IndexedDB heartbeat (markRunActive) cannot answer that on its
 * own: a page that is reloaded or closed mid-run leaves its last heartbeat
 * behind, and it reads as live for RUN_HEARTBEAT_STALE_MS. A Web Lock held
 * for the run's lifetime can - the browser releases it the moment the page
 * holding it is gone.
 */

const lockName = (bookId: string) => `audiobook-run:${bookId}`

function locks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null
}

/**
 * Takes the book's run lock for as long as the run lasts. Returns the
 * release, or null when the browser has no Web Locks (or another tab
 * already holds it - the run controller decides elsewhere whether two may
 * run; this only records that one is).
 */
export async function holdRunLock(bookId: string): Promise<(() => void) | null> {
  const manager = locks()
  if (!manager) return null
  return new Promise((resolve) => {
    void manager
      .request(lockName(bookId), { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null)
          return
        }
        return new Promise<void>((release) => resolve(release))
      })
      .catch(() => resolve(null))
  })
}

/** True or false when the browser can say; null when it cannot (no Web Locks). */
export async function runLiveInThisBrowser(bookId: string): Promise<boolean | null> {
  const manager = locks()
  if (!manager) return null
  try {
    const { held = [] } = await manager.query()
    return held.some((l) => l.name === lockName(bookId))
  } catch {
    return null
  }
}

/**
 * Cancels a generate-to-cloud reservation THIS device holds on the book.
 * For a generate run, cancelling settles it: audio already uploaded is kept
 * and counted. Used only once nothing in this browser is running the book -
 * the reservation is then a leftover of a page that died, and would
 * otherwise refuse the next run or delete until it settled by itself.
 */
export async function releaseOwnReservation(bookId: string, deviceId: string): Promise<boolean> {
  try {
    const summary = await fetch(`/api/books/${bookId}/renditions`, { cache: 'no-store' })
    if (!summary.ok) return false
    const { reservation } = (await summary.json()) as { reservation: { deviceId: string } | null }
    if (!reservation || reservation.deviceId !== deviceId) return false
    const cancel = await fetch(`/api/books/${bookId}/reservation`, {
      method: 'DELETE',
      headers: { 'x-device-id': deviceId },
    })
    return cancel.ok
  } catch {
    return false
  }
}

export type ReserveDetail = { error?: string; needed?: number; free?: number }

/**
 * Reserves cloud space for a generate run, reclaiming this device's own
 * leftover first when that is what stands in the way.
 *
 * Reloaded mid-run, the page that died still holds the book's reservation,
 * and the server answers every new one "busy" until the dead run's
 * heartbeat goes stale and its queue settles it - about two minutes of
 * Resume being refused for no reason the reader can see. If no tab of this
 * browser is running the book, a reservation this device holds can only be
 * that leftover: it is released (keeping what was uploaded) and the
 * reservation asked for again, once.
 */
export async function reserveGenerateRun(
  bookId: string,
  deviceId: string,
  body: { voiceId: string; chapterId?: string },
): Promise<{ res: Response; detail: ReserveDetail }> {
  const post = () =>
    fetch(`/api/books/${bookId}/reservation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': deviceId },
      body: JSON.stringify({ kind: 'generate-to-cloud', ...body }),
    })
  const read = async (res: Response): Promise<ReserveDetail> =>
    res.status === 409 ? ((await res.json().catch(() => ({}))) as ReserveDetail) : {}

  let res = await post()
  let detail = await read(res)
  if (
    detail.error === 'busy' &&
    (await runLiveInThisBrowser(bookId)) === false &&
    (await releaseOwnReservation(bookId, deviceId))
  ) {
    res = await post()
    detail = await read(res)
  }
  return { res, detail }
}
