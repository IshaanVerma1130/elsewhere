import { fetchFromGutenberg } from '@/lib/gutenberg/gutendex'

/**
 * Whether Project Gutenberg is answering, for the Store's notice.
 *
 * It asks for what a reader needs, not for the home page: a site in recovery
 * can serve its front page while downloads and covers fail, which is the
 * outage that matters here. One cover and one EPUB of a book that has always
 * been there (Pride and Prejudice), headers only.
 *
 * Per process, like the Store's other caches. A check never holds up a page:
 * `isDown` answers from the last result and starts the next check in the
 * background once the last one is a minute old. Until the first check
 * finishes it says "up", so a cold container never announces an outage it
 * has not seen.
 */

const COVER = 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg'
const EPUB = 'https://www.gutenberg.org/ebooks/1342.epub3.images'
const PROBE_TIMEOUT_MS = 8_000
const CHECK_EVERY_MS = 60_000
const RETRY_AFTER_MS = 2_000

async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetchFromGutenberg(url, {
      headers: {
        'accept-encoding': 'identity',
        'user-agent': 'EPUB-to-AudioBook-Converter (a status check)',
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    await res.body?.cancel().catch(() => {})
    return res.status === 200
  } catch {
    return false
  }
}

/** Both a cover and a book must come back: either missing is what a reader would hit. */
const probeGutenberg = async () => (await Promise.all([reachable(COVER), reachable(EPUB)])).every(Boolean)

type Options = { every?: number; retryAfter?: number; now?: () => number; sleep?: (ms: number) => Promise<void> }

/** The state machine, with the probe and the clock passed in so a test needs no network. */
export function createGutenbergMonitor(probe: () => Promise<boolean>, options: Options = {}) {
  const { every = CHECK_EVERY_MS, retryAfter = RETRY_AFTER_MS, now = Date.now } = options
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let down = false
  let checkedAt = -Infinity
  let running: Promise<void> | null = null

  async function check() {
    try {
      let ok = await probe()
      // One bad answer is a slow moment, not an outage: ask again before saying so.
      if (!ok) {
        await sleep(retryAfter)
        ok = await probe()
      }
      down = !ok
    } catch {
      // A probe that throws says nothing about Gutenberg; keep what was known.
    }
    checkedAt = now()
  }

  return {
    isDown(): boolean {
      if (!running && now() - checkedAt >= every) {
        running = check().finally(() => {
          running = null
        })
      }
      return down
    },
    /** Resolves when the check in flight, if any, is done. */
    settled: () => running ?? Promise.resolve(),
  }
}

const monitor = createGutenbergMonitor(probeGutenberg)

/**
 * STORE_GUTENBERG_DOWN=true or false forces the answer, for the owner to
 * override the check; anything else leaves it to the check.
 */
export function gutenbergDown(): boolean {
  const forced = process.env.STORE_GUTENBERG_DOWN?.trim().toLowerCase()
  if (forced === 'true') return true
  if (forced === 'false') return false
  return monitor.isDown()
}
