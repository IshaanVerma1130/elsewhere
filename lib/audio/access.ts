import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, chunks, books } from '@/lib/db/schema'

// Split out from app/api/audio/[key]/route.ts: a route.ts file may only
// export Next.js's own route fields (GET, POST, dynamic, runtime, etc.) —
// exporting a plain helper alongside GET fails next build's route-export
// validation ("... is not a valid Route export field"), even though it
// passes tsc and vitest, since neither of those apply that check.
export async function canUserAccessKey(
  userId: string,
  storageKey: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: audioRenditions.id })
    .from(audioRenditions)
    .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
    .innerJoin(books, eq(books.id, chunks.bookId))
    .where(and(eq(audioRenditions.storageKey, storageKey), eq(books.userId, userId)))
    .limit(1)
  return Boolean(row)
}
