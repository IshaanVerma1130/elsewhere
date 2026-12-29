import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getLogger } from '@/lib/log'
import { bucketFor, expiresAt } from './window'

/** One in this many calls also sweeps expired rows. */
const SWEEP_ODDS = 200

/**
 * Count one request against a key, and say whether it may proceed.
 *
 * A single statement: the INSERT ... ON CONFLICT DO UPDATE is atomic
 * under concurrency without a transaction or a lock, which is what
 * makes this safe when several serverless instances share one database.
 *
 * FAILS OPEN. If the limiter's own query fails, the request proceeds.
 * A limiter that takes the site down when the database hiccups
 * amplifies an outage instead of containing abuse.
 */
export async function consume(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const now = Date.now()
  const bucket = bucketFor(now, windowSeconds)
  const expires = expiresAt(bucket, windowSeconds)

  try {
    // expires.toISOString(), not the bare Date: with this drizzle 0.38 /
    // postgres.js 3.4.9 pairing, interpolating a Date directly into
    // db.execute(sql``) made every call throw at bind time and fail open
    // (see the mutation/verification notes in the task report). A string
    // sidesteps it. The exact mechanism inside drizzle's db.execute
    // wrapper was not pinned down — postgres.js's own serializers do map
    // timestamp OIDs to an ISO conversion when exercised directly, so the
    // cause is specific to something in that wrapper, not "postgres.js
    // skips its serializers" in general. Treat as unexplained, not fixed
    // by a known mechanism.
    const rows = await db.execute<{ count: number }>(sql`
      insert into rate_limits (key, bucket, count, expires_at)
      values (${key}, ${bucket}, 1, ${expires.toISOString()})
      on conflict (key, bucket)
      do update set count = rate_limits.count + 1
      returning count
    `)
    const count = Number(rows[0]?.count ?? 1)

    const result = {
      allowed: count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil((expires.getTime() - now) / 1000)),
    }

    if (Math.random() * SWEEP_ODDS < 1) {
      // Opportunistic, so there is no scheduled job to own on either
      // deployment target. Below the computed result, and in its own try,
      // so neither a rejected promise nor a synchronous throw from
      // db.execute here can land in the outer catch and turn an
      // already-decided refusal into a wrongful fail-open.
      //
      // `expires_at` is a naive `timestamp` (matching every other
      // timestamp column in lib/db/schema.ts), and `now()` is
      // `timestamptz`, so Postgres promotes the naive value using the
      // *session* TimeZone, not UTC. On a server whose session TimeZone
      // isn't UTC (e.g. this app's self-hosted deployment target, in
      // IST), naive `expires_at < now()` reads every row as already
      // expired and the sweep wipes still-live counters. `now() at time
      // zone 'utc'` strips to the naive UTC wall-clock so the comparison
      // matches what was written.
      try {
        void db
          .execute(sql`delete from rate_limits where expires_at < (now() at time zone 'utc')`)
          .catch(() => {})
      } catch {
        // Synchronous throw from issuing the sweep query itself; see above.
      }
    }

    return result
  } catch (err) {
    // Logged, not swallowed silently: a bare `catch {}` here would make a
    // real programming error (e.g. `sql` misused so every call throws)
    // indistinguishable from a genuine database hiccup, and the limiter
    // would fail open forever with no signal that it was doing so. This
    // does not change the fail-open behaviour below.
    getLogger().log({
      level: 'error',
      event: 'ratelimit.query.failed',
      err:
        err instanceof Error
          ? { name: err.name, message: err.message, stack: err.stack }
          : { name: 'NonError', message: String(err) },
    })
    return { allowed: true, retryAfterSeconds: 0 }
  }
}
