// Run nightly by cron (docs/self-hosting.md §8) - never against the dev database. Loads
// .env itself because a throwaway `node:24-alpine` container (the run image
// has no scripts/ or tsx) starts with nothing but --env-file's exports,
// which a plain `docker run --env-file` already supplies as process env;
// this is a fallback for `npx tsx scripts/storage-sweep.mts` run by hand
// outside that container, where nothing has loaded .env yet.
import fs from 'node:fs'
import path from 'node:path'

process.loadEnvFile?.('.env')

// Same guard, and the same reasoning, as scripts/move-images-to-disk.mts:
// this deletes files. A misconfigured store must refuse outright rather than
// walk an empty or wrong one and start "cleaning up" files getFileStorage()
// itself would never look at.
function refuse(message: string): never {
  console.error(`refusing to run: ${message}`)
  process.exit(1)
}

// R2 outranks LOCAL_STORAGE_DIR, exactly as getFileStorage() decides it (the
// sweep container is handed both: compose pins the directory, .env carries
// the bucket). A partial set refuses - guessing "local" would sweep a
// directory the app stopped using.
const R2_VARS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']
const r2Missing = R2_VARS.filter((name) => !process.env[name])
if (r2Missing.length > 0 && r2Missing.length < R2_VARS.length) {
  refuse(`R2 is partially configured; missing ${r2Missing.join(', ')}`)
}

if (r2Missing.length === 0) {
  console.log('storage: r2')
} else {
  // Local disk: absolute and already there (a relative path resolves against
  // whatever directory cron happens to run from; an unmounted volume would
  // be walked as if it were empty).
  const dir = process.env.LOCAL_STORAGE_DIR
  if (!dir) refuse('neither the R2 variables nor LOCAL_STORAGE_DIR is set')
  if (!path.isAbsolute(dir)) refuse(`LOCAL_STORAGE_DIR must be an absolute path, got "${dir}"`)
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    refuse(`LOCAL_STORAGE_DIR is not an existing directory: ${dir}`)
  }
}
if (!process.env.DATABASE_URL) refuse('DATABASE_URL is not set')

const { sweep } = await import('../lib/storage/sweep')
console.log(JSON.stringify(await sweep()))
process.exit(0)
