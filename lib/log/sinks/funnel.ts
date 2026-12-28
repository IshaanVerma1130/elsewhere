import type { LogEvent, LogSink } from '../types'
import { isFunnelEvent } from '../funnel'

/**
 * Keeps funnel events in the database, because the other sinks cannot answer
 * "how many per day over two weeks": stdout scrolls away, the ring holds 500
 * and dies with the process, and the file is dev-only.
 *
 * Fire-and-forget. write() must not throw and must not wait, so the insert
 * runs detached and a failure only reaches the console - never the logger,
 * which would feed this sink its own error and loop. One line per kind of
 * failure, so a database that is down does not become one line per event.
 *
 * The once-per-user events are not decided here: the insert is
 * ON CONFLICT DO NOTHING against the partial unique index in the schema, so
 * the first one wins no matter which tab or server sent it.
 *
 * The database client is imported on first use, not at module load: the
 * logger is loaded in places that have no DATABASE_URL (and a throw at
 * import time would take the logger down with it).
 */
export function createFunnelSink(): LogSink & { flush(): Promise<void> } {
  const pending = new Set<Promise<void>>()
  const reported = new Set<string>()

  async function insert(userId: string, bookId: string | null, event: string) {
    const [{ db }, { funnelEvents }] = await Promise.all([
      import('@/lib/db'),
      import('@/lib/db/schema'),
    ])
    await db.insert(funnelEvents).values({ userId, bookId, event }).onConflictDoNothing()
  }

  return {
    name: 'funnel',
    write(event: LogEvent) {
      try {
        if (!isFunnelEvent(event.event)) return
        if (typeof event.userId !== 'string' || event.userId === '') return
        const bookId = typeof event.bookId === 'string' ? event.bookId : null
        const p: Promise<void> = insert(event.userId, bookId, event.event)
          .catch((err: unknown) => {
            const kind = String((err as { code?: unknown })?.code ?? (err as Error)?.name ?? 'unknown')
            if (reported.has(kind)) return
            reported.add(kind)
            console.error(`funnel sink: could not record an event (${kind}): ${(err as Error)?.message}`)
          })
          .finally(() => {
            pending.delete(p)
          })
        pending.add(p)
      } catch {
        // Never throw from a sink.
      }
    },
    /** Tests: resolves once every insert started so far has settled. */
    async flush() {
      await Promise.all([...pending])
    },
  }
}
