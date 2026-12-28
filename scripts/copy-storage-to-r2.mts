// One-time (and safely repeatable) copy of everything under renditions/ and
// images/ from LOCAL_STORAGE_DIR into the R2 bucket, under the identical key.
//
//   LOCAL_STORAGE_DIR=/data/storage R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... \
//   R2_SECRET_ACCESS_KEY=... R2_BUCKET=... npx tsx scripts/copy-storage-to-r2.mts [--dry-run]
//
// The one place both stores are configured at once, so it builds the two
// adapters directly instead of asking getFileStorage() - which, with R2 set,
// would only ever hand back R2.
//
// An object is copied when the bucket has none under that key or one of a
// different size, then every size is checked again by HEAD. Prints
// `copied=N verified=N mismatched=N` and exits 1 if anything mismatched, so a
// re-run after a clean run copies nothing and says so. The local files are
// never touched. --dry-run lists what would be copied and exits 0, writing
// nothing to the bucket.
//
// --missing-only copies only keys the bucket does not have, and never
// overwrites: run it AFTER the app has switched to R2 to pick up files the
// old container wrote to the volume during the rolling deploy. Sizes are
// still all checked; differences are listed and do not fail the run.
import fs from 'node:fs'
import path from 'node:path'

process.loadEnvFile?.('.env')

function refuse(message: string): never {
  console.error(`refusing to run: ${message}`)
  process.exit(1)
}

const dryRun = process.argv.includes('--dry-run')
const missingOnly = process.argv.includes('--missing-only')
const unknown = process.argv.slice(2).filter((a) => a !== '--dry-run' && a !== '--missing-only')
if (unknown.length > 0) refuse(`unknown argument ${unknown.join(' ')} (accepted: --dry-run, --missing-only)`)

// Absolute and already there: a relative path resolves against wherever the
// script happens to run, and an unmounted volume would look like an empty
// store with nothing to copy.
const dir = process.env.LOCAL_STORAGE_DIR
if (!dir) refuse('LOCAL_STORAGE_DIR is not set')
if (!path.isAbsolute(dir)) refuse(`LOCAL_STORAGE_DIR must be an absolute path, got "${dir}"`)
if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
  refuse(`LOCAL_STORAGE_DIR is not an existing directory: ${dir}`)
}

const { r2ConfigFromEnv } = await import('../lib/adapters')
const { LocalAudioStorage } = await import('../lib/adapters/storage/local')
const { R2AudioStorage } = await import('../lib/adapters/storage/r2')

let r2Config: ReturnType<typeof r2ConfigFromEnv>
try {
  r2Config = r2ConfigFromEnv(process.env)
} catch (err) {
  refuse(err instanceof Error ? err.message : String(err))
}
if (!r2Config) refuse('the R2 variables are not set (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)')

const { copyStorage } = await import('../lib/storage/copy-to-r2')

const result = await copyStorage(new LocalAudioStorage(dir), new R2AudioStorage(r2Config), { dryRun, missingOnly })
console.log(`${result.total} files under ${dir}${missingOnly ? ' (missing only)' : ''}`)

if (dryRun) {
  for (const key of result.toCopy) console.log(`would copy ${key}`)
  console.log(`dry run: would copy ${result.toCopy.length} of ${result.total}; nothing written`)
  process.exit(0)
}

for (const m of result.mismatches) console.error(`mismatch ${m.key}: local=${m.source} r2=${m.destination}`)
console.log(`copied=${result.copied} verified=${result.verified} mismatched=${result.mismatches.length}`)
// In --missing-only a size difference is the bucket holding a newer object
// than the volume's stale copy, which is the case the mode exists to leave
// alone; listed above, but not a failure.
process.exit(result.mismatches.length > 0 && !missingOnly ? 1 : 0)
