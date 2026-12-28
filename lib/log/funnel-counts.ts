import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { FUNNEL_EVENTS, type FunnelEvent } from './funnel'

export type FunnelDay = { day: string; counts: Record<FunnelEvent, number> }

/**
 * Counts per UTC day for the last `days` days, today included, newest first.
 * Days with nothing in them are still returned, as zeros - a gap in the
 * table would read as "the page lost a row", not "nobody did anything".
 *
 * The window starts at the beginning of the oldest day rather than at
 * now() minus N days, so the oldest row is a whole day and not a partial one
 * that looks like a dip.
 *
 * Lives apart from funnel.ts, which browser code imports: this one pulls in
 * the database client.
 */
export async function funnelCounts(days: number): Promise<FunnelDay[]> {
  const rows = await db.execute<{ day: string; event: string; n: number }>(sql`
    select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as day,
           event,
           count(*)::int as n
    from funnel_events
    where created_at >= (date_trunc('day', now() at time zone 'UTC') - make_interval(days => ${days - 1})) at time zone 'UTC'
    group by 1, 2
  `)

  const zero = () => Object.fromEntries(FUNNEL_EVENTS.map((e) => [e, 0])) as Record<FunnelEvent, number>
  const out: FunnelDay[] = []
  const today = new Date()
  for (let i = 0; i < days; i += 1) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i))
    out.push({ day: d.toISOString().slice(0, 10), counts: zero() })
  }
  const byDay = new Map(out.map((d) => [d.day, d]))
  for (const r of rows) {
    const bucket = byDay.get(r.day)
    if (bucket && r.event in bucket.counts) bucket.counts[r.event as FunnelEvent] = r.n
  }
  return out
}
