// scripts/move-images-to-disk.mts
// Moves every image still held as bytea onto disk, then drops the column.
// Safe to re-run: it only touches rows whose bytes are still in Postgres,
// and says "nothing to move" once the column is gone.
//   LOCAL_STORAGE_DIR="$PWD/storage" npx tsx scripts/move-images-to-disk.mts
//
// Raw SQL rather than the drizzle schema, on purpose: the schema no longer
// has a `bytes` column (the app must not read it), so a drizzle query for it
// rendered `where  is not null` and the script could never run. This file
// depends only on the table as it exists in the database being migrated.
//
// It nulls data that cannot be recreated - the source EPUBs are not kept -
// so every step that could lose an image refuses instead of guessing.
import fs from 'node:fs'
import path from 'node:path'
import postgres from 'postgres'

process.loadEnvFile?.('.env')

function refuse(message: string): never {
  console.error(`refusing to run: ${message}`)
  process.exit(1)
}

// Absolute and already there, because a relative path resolves against
// whatever directory the script happens to run from, and a typo'd or
// unmounted directory would be created fresh: either way the files land
// somewhere the app never looks, and then their only other copy is nulled.
const dir = process.env.LOCAL_STORAGE_DIR
if (!dir) refuse('LOCAL_STORAGE_DIR is not set')
if (!path.isAbsolute(dir)) refuse(`LOCAL_STORAGE_DIR must be an absolute path, got "${dir}"`)
if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
  refuse(`LOCAL_STORAGE_DIR is not an existing directory: ${dir}`)
}
const url = process.env.DATABASE_URL
if (!url) refuse('DATABASE_URL is not set')

const { getFileStorage } = await import('../lib/adapters')
const { imageKey } = await import('../lib/pipeline/ingest')

const sql = postgres(url, { max: 1 })
const storage = getFileStorage()

async function hasBytesColumn(): Promise<boolean> {
  const [row] = await sql`
    select exists (
      select 1 from information_schema.columns
      where table_schema = current_schema() and table_name = 'book_images' and column_name = 'bytes'
    ) as present`
  return row.present
}

if (!(await hasBytesColumn())) {
  console.log('nothing to move: book_images has no bytes column')
  await sql.end()
  process.exit(0)
}

// getFileStorage() picks R2 over LOCAL_STORAGE_DIR when it is configured, so
// say which one the images are about to land in.
const { r2ConfigFromEnv } = await import('../lib/adapters')
console.log(`database: ${new URL(url).pathname.slice(1)}  storage: ${r2ConfigFromEnv(process.env) ? 'r2' : dir}`)
let moved = 0
for (;;) {
  const batch = await sql<{ id: string; book_id: string; href: string; media_type: string; bytes: Buffer }[]>`
    select id, book_id, href, media_type, bytes from book_images where bytes is not null limit 50`
  if (batch.length === 0) break
  for (const row of batch) {
    const key = imageKey(row.book_id, row.href, row.media_type)
    await storage.put(key, new Uint8Array(row.bytes), row.media_type)
    // The write is checked before the only other copy goes. A short file
    // here would otherwise be discovered as a broken picture, long after the
    // bytes that could have repaired it were gone.
    const written = await storage.size(key)
    if (written !== row.bytes.length) {
      console.error(`size mismatch for image ${row.id} (${key}): wrote ${written}, expected ${row.bytes.length}`)
      console.error(`stopped after moving ${moved}; this row still has its bytes`)
      await sql.end()
      process.exit(1)
    }
    await sql`update book_images set storage_key = ${key}, bytes = null where id = ${row.id}`
    moved++
  }
  console.log(`moved ${moved}`)
}
console.log(`moved ${moved} images to disk`)

// Migration 0018 drops the column only when it is already empty, so on a
// database that had images it is this script that finishes the job.
const [left] = await sql`select count(*)::int as n from book_images where bytes is not null`
if (left.n === 0) {
  await sql`alter table book_images drop column if exists bytes`
  console.log('dropped book_images.bytes')
} else {
  console.error(`${left.n} rows still hold bytes; column kept`)
  await sql.end()
  process.exit(1)
}
await sql.end()
process.exit(0)
