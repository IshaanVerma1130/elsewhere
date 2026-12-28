import type { TourName } from '@/lib/tour/db'
import { tourSeenHere } from '@/lib/tour/seen'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useSynthesisStore } from '@/stores/synthesisStore'

/**
 * The panels a tour can open to show round, by the tour that explains them.
 * Closing needs no counterpart: each is a Sheet, whose <dialog> reports
 * its own close to whoever opened it.
 */
const OPEN: Partial<Record<TourName, () => boolean>> = {
  themes: () => {
    useReaderChrome.getState().open('settings')
    return true
  },
  studio: () => {
    const handle = useSynthesisStore.getState().handle
    handle?.openStudio()
    return Boolean(handle)
  },
}

/** Long enough for one sheet to finish leaving before the next arrives. */
const BETWEEN_MS = 350

let queue: TourName[] = []
let running: TourName | null = null

function advance() {
  running = null
  while (queue.length > 0) {
    const next = queue.shift()!
    if (OPEN[next]?.()) {
      running = next
      return
    }
  }
}

/**
 * Goes on from a finished tour into the panels it only mentions - the
 * reader's Aa and Audio - opening each in turn so its own tour plays over
 * it, rather than waiting for the reader to find the panel themselves.
 * Tours already seen, here or (per `names`, from the server) anywhere, are
 * passed over.
 */
export function continueInto(names: readonly TourName[]) {
  queue = names.filter((n) => !tourSeenHere(n) && OPEN[n])
  window.setTimeout(advance, 0)
}

/** Whether this tour's panel was opened by the tour, not the reader. */
export const openedByTour = (name: TourName) => running === name

/** Whether another panel's tour follows this one. */
export const moreAfter = (name: TourName) => running === name && queue.length > 0

/**
 * A tour that was opened by the chain has ended: close its panel, and on
 * to the next unless it was skipped (Skip is "no more tour", not "next").
 */
export function leave(name: TourName, sheet: HTMLDialogElement | null, skipped: boolean) {
  if (running !== name) return
  running = null
  if (skipped) queue = []
  sheet?.close()
  if (queue.length > 0) window.setTimeout(advance, BETWEEN_MS)
}
