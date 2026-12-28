import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'
import { DEFAULT_READING, parseReadingSettings, type ReadingSettings, type ReadingSettingsUpdate } from './reading-settings'

/** The reader's saved settings, or the defaults. Never throws for a bad row. */
export async function readingSettingsFor(userId: string): Promise<ReadingSettings> {
  const [row] = await db
    .select({
      size: userSettings.readingSize,
      face: userSettings.readingFace,
      leading: userSettings.readingLeading,
      wordHighlight: userSettings.readingWordHighlight,
      margins: userSettings.readingMargins,
      justify: userSettings.readingJustify,
      bold: userSettings.readingBold,
    })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1)
  if (!row) return DEFAULT_READING
  try {
    return parseReadingSettings(row)
  } catch {
    return DEFAULT_READING
  }
}

/** An absent optional setting is left as stored (or the column default on a first save). */
export async function saveReadingSettings(userId: string, s: ReadingSettingsUpdate): Promise<void> {
  const values = {
    readingSize: s.size,
    readingFace: s.face,
    readingLeading: s.leading,
    ...(s.wordHighlight === undefined ? {} : { readingWordHighlight: s.wordHighlight }),
    ...(s.margins === undefined ? {} : { readingMargins: s.margins }),
    ...(s.justify === undefined ? {} : { readingJustify: s.justify }),
    ...(s.bold === undefined ? {} : { readingBold: s.bold }),
  }
  await db
    .insert(userSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userSettings.userId, set: values })
}
