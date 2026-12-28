function num(name: string, fallback: number): number {
  const raw = process.env[name]
  const parsed = raw === undefined ? NaN : Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * What one free account may do, and the cloud allowance a Member gets.
 *
 * Read from the environment on every call rather than captured at import,
 * so a deployment can change a cap without a rebuild - and so a test can
 * set one without reloading the module. An empty value counts as unset.
 *
 * Lives apart from lib/limits.ts, which asserts against these, because
 * lib/billing/entitlements.ts needs the numbers and lib/limits.ts needs
 * entitlements: defining them in either would make the two import each
 * other. lib/limits.ts re-exports `limits`, so callers are unchanged.
 *
 * Text is not capped: it costs a few megabytes of Postgres, and the book,
 * narration and cloud-audio caps already bound what a Free account can
 * do. Narration is metered in time, not passages: 20 hours a month is
 * 72,000,000 ms.
 */
export function limits() {
  return {
    books: num('LIMIT_BOOKS', 5),
    narrationMsPerMonth: num('LIMIT_NARRATION_MS_PER_MONTH', 72_000_000),
    cloudAudioBytes: num('LIMIT_CLOUD_AUDIO_BYTES', 1_073_741_824),
    memberCloudAudioBytes: num('LIMIT_MEMBER_CLOUD_AUDIO_BYTES', 21_474_836_480),
    diskFloorBytes: num('LIMIT_DISK_FLOOR_BYTES', 10_737_418_240),
  }
}
