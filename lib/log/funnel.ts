import type { LogEvent } from './types'

/**
 * The funnel, in the order the /logs table shows it: a reader's path from
 * first upload to the habits that mean the product is working.
 *
 * Funnel events are ordinary log events - `log.log(funnel(...))` on the
 * server, `clientLog(funnel(...))` in the browser - so they reach stdout and
 * the ring like any other. The funnel sink (sinks/funnel.ts) is what makes
 * them countable, and it reads this list to decide what to keep.
 *
 * Kept free of any database import so browser code can use it.
 */
export const FUNNEL_EVENTS = [
  'funnel.upload_started',
  'funnel.upload_succeeded',
  'funnel.upload_failed',
  'funnel.duplicate_blocked',
  'funnel.second_book_uploaded',
  'funnel.model_download_started',
  'funnel.model_download_completed',
  'funnel.first_passage_generated',
  'funnel.first_play',
  'funnel.played_2_minutes',
  'funnel.note_created',
  'funnel.focus_mode_entered',
] as const

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number]

export function isFunnelEvent(name: string): name is FunnelEvent {
  return (FUNNEL_EVENTS as readonly string[]).includes(name)
}

/**
 * The steps only the browser can see, and so the only funnel events
 * /api/logs accepts from it. The rest are logged by the server where it
 * witnesses them; a client sending "upload succeeded" or "note created"
 * for itself would otherwise inflate the steps that matter most.
 */
const FROM_BROWSER: readonly FunnelEvent[] = [
  'funnel.upload_started',
  'funnel.upload_failed',
  'funnel.model_download_started',
  'funnel.model_download_completed',
  'funnel.first_play',
  'funnel.played_2_minutes',
  'funnel.focus_mode_entered',
]

/** Whether the browser may send this event: anything not a funnel step, or one of the steps above. */
export function browserMaySend(name: string): boolean {
  return !isFunnelEvent(name) || FROM_BROWSER.includes(name)
}

/**
 * Builds the log event for a funnel step. Typed on the name because the sink
 * silently ignores anything not in the list - a typo at a call site would
 * otherwise lose the event without a trace.
 *
 * Callers pass ids, sizes and durations only. No text, file name or note
 * content belongs in a funnel event: the table is kept indefinitely.
 */
export function funnel(
  name: FunnelEvent,
  fields: { bookId?: string } & Record<string, unknown> = {},
): LogEvent {
  return { level: 'info', event: name, msg: name.slice('funnel.'.length).replace(/_/g, ' '), ...fields }
}
