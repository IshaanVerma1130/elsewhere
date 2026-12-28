import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'

export type ReaderView = 'scroll' | 'pages'

export const isReaderView = (v: unknown): v is ReaderView => v === 'scroll' || v === 'pages'

/**
 * How this account's books open, or null when it has not been chosen yet
 * (the first sign-in asks). A bad row reads as unchosen rather than throwing.
 */
export async function defaultViewFor(userId: string): Promise<ReaderView | null> {
  const [row] = await db
    .select({ view: userSettings.readerDefaultView })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1)
  return isReaderView(row?.view) ? row.view : null
}

export async function saveDefaultView(userId: string, view: ReaderView): Promise<void> {
  await db
    .insert(userSettings)
    .values({ userId, readerDefaultView: view })
    .onConflictDoUpdate({ target: userSettings.userId, set: { readerDefaultView: view } })
}
