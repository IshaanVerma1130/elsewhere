import type { AudioStorage } from '@/lib/adapters/storage/types'

export type CopyResult = {
  /** Every file found under renditions/ and images/ in the source. */
  total: number
  /** Keys that needed copying (not written when dryRun). */
  toCopy: string[]
  copied: number
  /** Keys whose size now matches on both sides. Not computed on a dry run. */
  verified: number
  mismatches: { key: string; source: number | null; destination: number | null }[]
}

const CONTENT_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}
const contentTypeOf = (key: string) => CONTENT_TYPES[key.split('.').pop()!] ?? 'application/octet-stream'

/** Runs `fn` over `items` a few at a time; one failure rejects the lot. */
async function pool<T>(items: T[], width: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) await fn(items[next++])
    }),
  )
}

/**
 * Copies everything under renditions/ and images/ from `source` to
 * `destination` under the identical key, then checks every size.
 *
 * Default: an object is copied when the destination has none, or one of a
 * different size. `missingOnly`: only when the destination has none - the
 * pass to run AFTER the app has switched to the destination, when it may
 * hold a newer object under a deterministic rendition key than the source's
 * stale copy; a size difference is then reported, never overwritten.
 * `dryRun` writes nothing and skips verification. The source is only read.
 */
export async function copyStorage(
  source: AudioStorage,
  destination: AudioStorage,
  opts: { dryRun?: boolean; missingOnly?: boolean },
): Promise<CopyResult> {
  const keys = [...(await source.list('renditions/')), ...(await source.list('images/'))]
    .map((f) => f.key)
    .sort()

  const toCopy: string[] = []
  await pool(keys, 8, async (key) => {
    const there = await destination.size(key)
    if (opts.missingOnly ? there === null : there !== (await source.size(key))) toCopy.push(key)
  })
  toCopy.sort()

  if (opts.dryRun) return { total: keys.length, toCopy, copied: 0, verified: 0, mismatches: [] }

  let copied = 0
  await pool(toCopy, 4, async (key) => {
    await destination.put(key, await source.get(key), contentTypeOf(key))
    copied++
  })

  let verified = 0
  const mismatches: CopyResult['mismatches'] = []
  await pool(keys, 8, async (key) => {
    const [here, there] = [await source.size(key), await destination.size(key)]
    if (here !== null && here === there) verified++
    else mismatches.push({ key, source: here, destination: there })
  })
  mismatches.sort((a, b) => a.key.localeCompare(b.key))

  return { total: keys.length, toCopy, copied, verified, mismatches }
}
