import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'

export type TourName = 'library' | 'reader' | 'themes' | 'studio'
export const TOUR_NAMES: readonly TourName[] = ['library', 'reader', 'themes', 'studio']

const column = {
  library: 'tourLibrarySeenAt',
  reader: 'tourReaderSeenAt',
  themes: 'tourThemesSeenAt',
  studio: 'tourStudioSeenAt',
} as const

/**
 * Whether this reader still has the given tour ahead of them.
 *
 * Fails closed: a read that throws answers false, so a database hiccup
 * never puts a tour over the page of someone who has already seen it.
 */
export async function tourPending(userId: string, tour: TourName): Promise<boolean> {
  try {
    const [row] = await db
      .select({ seen: userSettings[column[tour]] })
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1)
    return !row?.seen
  } catch {
    return false
  }
}

export async function markTourSeen(userId: string, tour: TourName): Promise<void> {
  const values = { [column[tour]]: new Date() }
  await db
    .insert(userSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userSettings.userId, set: values })
}

/** "Replay tour": every tour shows again, where it lives. */
export async function resetTours(userId: string): Promise<void> {
  await db
    .update(userSettings)
    .set({ tourLibrarySeenAt: null, tourReaderSeenAt: null, tourThemesSeenAt: null, tourStudioSeenAt: null })
    .where(eq(userSettings.userId, userId))
}
