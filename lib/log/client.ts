import type { LogEvent } from './types'

const ENDPOINT = '/api/logs'
// Comfortably under the server's 50-event batch cap (Task 9) so a normal
// threshold-triggered flush never needs to split. Chunking only matters when
// something forces a much deeper queue out the door in one call (the 200-cap
// drain below).
const FLUSH_THRESHOLD = 20
const FLUSH_INTERVAL_MS = 10_000
// Beyond this the browser tab is misbehaving (a render loop screaming
// errors, say). The cap turns that into a bounded counter instead of
// unbounded memory growth in the user's tab.
const QUEUE_CAP = 200
const MAX_BATCH = 50

let queue: LogEvent[] = []
let droppedCount = 0
// True while at least one flush's network calls are outstanding. Only the
// threshold-triggered auto-flush inside clientLog consults this — it exists
// to stop a tight burst of events from firing a new request per event once
// the queue is already over threshold and a request is in flight. A manual
// flush (the timer, visibilitychange, or an explicit flushClientLogs() call)
// always goes through regardless, so nothing queued can get stuck behind a
// slow or hung request forever.
let sending = false
let timer: ReturnType<typeof setInterval> | null = null
let visibilityHandler: (() => void) | null = null

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

// Best-effort synchronous send for the "page is going away" path. Not
// available in jsdom (tests always fall through to fetch), and not
// guaranteed to exist in every browser either, so it is purely an
// optimization on top of the fetch path, never a dependency.
function sendBeacon(events: LogEvent[]): boolean {
  try {
    return navigator.sendBeacon?.(ENDPOINT, JSON.stringify({ events })) ?? false
  } catch {
    return false
  }
}

// A failed log upload must never surface to the user or break the page, so
// every network call this module makes is swallowed here.
function send(events: LogEvent[]): Promise<void> {
  return fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
  })
    .then(() => undefined)
    .catch(() => undefined)
}

function performFlush(preferBeacon: boolean): void {
  if (queue.length === 0 && droppedCount === 0) return

  const batch = queue
  queue = []
  if (droppedCount > 0) {
    batch.push({
      level: 'warn',
      event: 'app.client.dropped',
      msg: `${droppedCount} client log event(s) dropped: queue exceeded ${QUEUE_CAP}`,
      count: droppedCount,
    })
    droppedCount = 0
  }

  const chunks = chunk(batch, MAX_BATCH)
  const pending: Promise<void>[] = []
  for (const c of chunks) {
    if (preferBeacon && sendBeacon(c)) continue
    pending.push(send(c))
  }

  if (pending.length === 0) return
  sending = true
  Promise.allSettled(pending).finally(() => {
    sending = false
  })
}

/** Lazily wires the timer and visibilitychange flush triggers, once. */
function ensureInfra(): void {
  if (timer !== null) return
  if (typeof window === 'undefined') return

  timer = setInterval(() => performFlush(false), FLUSH_INTERVAL_MS)
  // An always-on interval, not one started/stopped around queue occupancy:
  // a 10-second wakeup that no-ops on an empty queue is cheap (an array
  // length check), while starting and stopping a timer around queue state
  // is a second piece of state that can itself drift out of sync. unref()
  // (Node-only; a no-op in real browsers) keeps this interval from holding
  // a test process, or a script relying on the process exiting, open.
  const maybeUnref = (timer as unknown as { unref?: () => void }).unref
  maybeUnref?.call(timer)

  if (typeof document !== 'undefined') {
    visibilityHandler = () => {
      if (document.visibilityState === 'hidden') performFlush(true)
    }
    document.addEventListener('visibilitychange', visibilityHandler)
  }
}

export function clientLog(event: LogEvent): void {
  queue.push(event)

  if (queue.length > QUEUE_CAP) {
    const excess = queue.length - QUEUE_CAP
    queue.splice(0, excess)
    droppedCount += excess
  }

  ensureInfra()

  if (queue.length >= FLUSH_THRESHOLD && !sending) {
    performFlush(false)
  }
}

export function flushClientLogs(): void {
  performFlush(false)
}

export function installClientErrorHandlers(): () => void {
  const onError = (e: ErrorEvent) => {
    clientLog({
      level: 'error',
      event: 'app.client.error',
      msg: e.message,
      err: { name: e.error?.name ?? 'Error', message: e.message, stack: e.error?.stack },
    })
  }
  const onRejection = (e: PromiseRejectionEvent) => {
    const reason = e.reason
    const message = reason instanceof Error ? reason.message : String(reason)
    clientLog({
      level: 'error',
      // Distinct from app.client.error: this is how a worker hang actually
      // surfaces (a rejected promise, not a thrown sync error), and the two
      // must be tellable apart by grepping the event name alone.
      event: 'app.client.unhandledrejection',
      msg: message,
      err: {
        name: reason instanceof Error ? reason.name : 'UnhandledRejection',
        message,
        stack: reason instanceof Error ? reason.stack : undefined,
      },
    })
  }

  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)

  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
  }
}

export function __resetClientLogForTests(): void {
  queue = []
  droppedCount = 0
  sending = false
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  if (visibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityHandler)
    visibilityHandler = null
  }
}
