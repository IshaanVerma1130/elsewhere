import type { AccountUsage } from '@/lib/billing/usage'
import type { Translator } from '@/i18n/types'

const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const GB = 1024 ** 3

function hoursAndMinutes(ms: number) {
  return { hours: Math.floor(ms / HOUR_MS), minutes: Math.floor((ms % HOUR_MS) / MINUTE_MS) }
}

/** "6h 40m", "6h", "40m": whole minutes, rounded down, so a meter never reads ahead of the truth. */
export function formatHours(ms: number, t: Translator): string {
  const { hours, minutes } = hoursAndMinutes(ms)
  if (hours === 0) return t('minutesShort', { minutes })
  return minutes === 0 ? t('hoursShort', { hours }) : t('hoursMinutesShort', { hours, minutes })
}

/** The same duration in words, for a screen reader: "6 hours 40 minutes". */
function speakHours(ms: number, t: Translator): string {
  const { hours, minutes } = hoursAndMinutes(ms)
  if (hours === 0) return t('minutesSpoken', { minutes })
  return minutes === 0 ? t('hoursSpoken', { hours }) : t('hoursMinutesSpoken', { hours, minutes })
}

/** Used gigabytes to two places ("0.62"), against a whole-number quota ("1"). */
const used = (bytes: number) => (bytes / GB).toFixed(2)
const quotaOf = (bytes: number) => {
  const n = bytes / GB
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

/** How full a meter is, 0 to 1; null when there is no limit to be full of. */
export function fill(used: number, limit: number | null): number | null {
  if (limit === null) return null
  return limit > 0 ? Math.min(1, used / limit) : 1
}

/**
 * One allowance as the menu draws it. `value` is the figure (null reads
 * "No limit"), `spoken` the same in words for assistive tech, `fraction` how
 * full the bar is (null: no bar, there is nothing to be full of).
 */
export type Meter = { label: string; value: string | null; spoken: string; fraction: number | null }

/** `t` reads the `account.meters` messages. */
export function meters(usage: AccountUsage, t: Translator): Meter[] {
  const { narration, cloud, books } = usage
  return [
    narration.limitMs === null
      ? { label: t('narration'), value: null, spoken: t('noLimit'), fraction: null }
      : {
          label: t('narration'),
          value: `${formatHours(narration.usedMs, t)} / ${formatHours(narration.limitMs, t)}`,
          spoken: t('narrationSpoken', { used: speakHours(narration.usedMs, t), limit: speakHours(narration.limitMs, t) }),
          fraction: fill(narration.usedMs, narration.limitMs),
        },
    {
      label: t('cloud'),
      value: t('cloudValue', { used: used(cloud.usedBytes), quota: quotaOf(cloud.quotaBytes) }),
      spoken: t('cloudSpoken', {
        used: used(cloud.usedBytes),
        quota: quotaOf(cloud.quotaBytes),
        single: cloud.quotaBytes === GB ? 'yes' : 'no',
      }),
      fraction: fill(cloud.usedBytes, cloud.quotaBytes),
    },
    books.limit === null
      ? { label: t('books'), value: String(books.count), spoken: t('booksSpoken', { count: books.count }), fraction: null }
      : {
          label: t('books'),
          value: `${books.count} / ${books.limit}`,
          spoken: t('booksOfSpoken', { count: books.count, limit: books.limit }),
          fraction: fill(books.count, books.limit),
        },
  ]
}
