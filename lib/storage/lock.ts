import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'

// drizzle-orm/postgres-js infers the transaction callback's argument type
// from db.transaction itself, so this stays correct across drizzle upgrades
// rather than hand-naming a type that could drift from it.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Its own module, not lib/storage/quota.ts (fix round 1): lib/pipeline/
 * ingest.ts's deleteBook (Part 4 R11d) needs to call this, and quota.ts
 * imports NotFoundError from ingest.ts - defining the lock in quota.ts
 * would make ingest.ts and quota.ts import each other, the same class of
 * cycle lib/storage/errors.ts already exists to avoid between home.ts and
 * quota.ts.
 *
 * Anything that changes a user's stored or reserved bytes, or a book's
 * home, must take this lock first, inside its own transaction. It
 * serialises every writer of one reader's storage against every other, so
 * two cannot both read a usage, or a reservation, that is about to change
 * under them - the same guarantee for settle and cancel that the
 * oversubscribe test exists to pin for reserve. reserve, settleReservation,
 * cancelReservation, deleteBook, deleteUnreferenced and the move-to-device
 * flip all take it before reading anything.
 */
export async function lockUserStorage(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'reserve:' + userId}))`)
}
