#!/usr/bin/env node
/**
 * Delete generated audio — the audio_renditions rows AND the files on disk —
 * so a book can be regenerated from scratch.
 *
 * Deliberately plain .mjs with no imports from lib/: this has to run over ssh
 * on a Raspberry Pi with no build step, no vite-node, and no dev dependencies
 * installed. It talks to Postgres with the driver the app already depends on
 * and to the filesystem with node:fs. The cost is that the table and column
 * names are repeated here; the alternative was a script that cannot run where
 * it is most needed.
 *
 * Dry run by default. Nothing is deleted without --yes, because this is not
 * recoverable: the MP3s are the output of hours of inference.
 *
 *   node scripts/clear-renditions.mjs                  # report only
 *   node scripts/clear-renditions.mjs --yes            # EVERY book, EVERY voice
 *   node scripts/clear-renditions.mjs --book <id>      # one book, report only
 *   node scripts/clear-renditions.mjs --voice af_kore  # one voice, every book
 *   node scripts/clear-renditions.mjs --book <id> --voice af_heart --yes
 *   node scripts/clear-renditions.mjs --yes --keep-positions
 *   node scripts/clear-renditions.mjs --yes --renormalize
 *
 * With neither --book nor --voice this takes everything. The dry run prints
 * the breakdown by voice first, because "clear the renditions" reads like it
 * means one voice and it does not.
 */
import postgres from 'postgres'
import { stat, unlink, rmdir, readdir } from 'node:fs/promises'
import path from 'node:path'

// Explicit environment wins over .env, so the target can be overridden on the
// command line — which is also the only way to point this at a scratch
// database rather than the real one.
{
  const before = { ...process.env }
  try {
    process.loadEnvFile?.('.env')
  } catch {
    // No .env is fine: the variables may already be in the environment.
  }
  for (const [key, value] of Object.entries(before)) process.env[key] = value
}

const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const valueOf = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : null
}

const apply = has('--yes')
const bookId = valueOf('--book')
const voiceId = valueOf('--voice')
const keepPositions = has('--keep-positions')
// Normalization is written once and then never recomputed: synthesizeChunk
// and prepareChunk both skip it when normalizedText is already set. So a
// change to the normalizer - new unit expansions, brackets becoming commas -
// has NO effect on a book that has already been generated once. Clearing the
// text is the only way to pick those up, and it necessarily means
// re-synthesizing, which is why it lives behind a flag on this script rather
// than in one of its own.
const renormalize = has('--renormalize')

const databaseUrl = process.env.DATABASE_URL
const storageDir = process.env.LOCAL_STORAGE_DIR

if (!databaseUrl) {
  console.error('DATABASE_URL is not set. Is .env present?')
  process.exit(1)
}
// Refuses, rather than deleting from R2, because this script is deliberately
// free of lib/ imports (it runs on the Pi with no build step) and so has no
// R2 client. With R2 configured the volume holds only stale copies: clearing
// just the rows and those files would leave the real audio in the bucket,
// unreferenced, for the sweep to find a day later - or never, if it is
// still inside the orphan age.
if (['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].some((name) => process.env[name])) {
  console.error(
    'R2 is configured, so the audio lives in the bucket and this script (which only ' +
      'deletes files under LOCAL_STORAGE_DIR) would leave it behind.\n' +
      'Refusing to run. Unset the R2_* variables to clear a local deployment.',
  )
  process.exit(1)
}
if (!storageDir) {
  // Said out loud rather than skipped: deleting the rows while leaving the
  // objects behind is exactly the orphaning bug this script exists to undo.
  console.error(
    'LOCAL_STORAGE_DIR is not set, so this script cannot delete the audio files.\n' +
      'If storage has moved to another backend, delete its objects there too — ' +
      'removing only the rows orphans them permanently, because access is ' +
      'checked against the rows.',
  )
  process.exit(1)
}

const storageRoot = path.resolve(storageDir)
const sql = postgres(databaseUrl, { max: 2 })

/** Keys come from our own database, but a bad one must not escape the tree. */
function safeResolve(key) {
  const full = path.resolve(storageRoot, key)
  if (full !== storageRoot && !full.startsWith(storageRoot + path.sep)) return null
  return full
}

async function main() {
  // Conditions composed rather than branched: with two optional filters the
  // branch count doubles every time one is added, and the delete below has to
  // match this selection exactly or it removes files it never counted.
  const conditions = []
  if (bookId) conditions.push(sql`c.book_id = ${bookId}`)
  if (voiceId) conditions.push(sql`r.voice_id = ${voiceId}`)
  const where = conditions.length
    ? conditions.reduce((acc, cond) => sql`${acc} AND ${cond}`, sql`WHERE true`)
    : sql``

  const rows = await sql`
    SELECT r.id, r.storage_key, r.duration_ms, r.voice_id, c.book_id
    FROM audio_renditions r
    JOIN chunks c ON c.id = r.chunk_id
    ${where}
  `

  if (rows.length === 0) {
    console.log(
      `Nothing to clear${bookId ? ` for book ${bookId}` : ''}${voiceId ? ` in voice ${voiceId}` : ''}.`,
    )
    return
  }

  let bytes = 0
  let missing = 0
  for (const row of rows) {
    const full = safeResolve(row.storage_key)
    if (!full) continue
    try {
      bytes += (await stat(full)).size
    } catch {
      missing += 1
    }
  }

  const books = new Set(rows.map((r) => r.book_id))
  const audioMs = rows.reduce((sum, r) => sum + (r.duration_ms ?? 0), 0)

  // Printed before anything is deleted, because the breakdown is the thing a
  // reader is actually checking: "clear the renditions" sounds like it means
  // the voice you are working on, and unscoped it means all of them.
  const byVoice = new Map()
  for (const row of rows) {
    const seen = byVoice.get(row.voice_id) ?? { n: 0, ms: 0 }
    seen.n += 1
    seen.ms += row.duration_ms ?? 0
    byVoice.set(row.voice_id, seen)
  }
  console.log(`renditions:  ${rows.length}`)
  for (const [voice, seen] of [...byVoice].sort((a, b) => b[1].n - a[1].n)) {
    console.log(`   ${voice.padEnd(16)} ${String(seen.n).padStart(5)}  ${(seen.ms / 3_600_000).toFixed(2)}h`)
  }
  console.log(`books:       ${books.size}${bookId ? ` (scoped to ${bookId})` : ''}`)
  if (!voiceId && byVoice.size > 1) {
    console.log(`             every voice above — pass --voice to keep the others`)
  }
  console.log(`on disk:     ${(bytes / 1_048_576).toFixed(1)} MB`)
  console.log(`audio:       ${(audioMs / 3_600_000).toFixed(2)} hours`)
  if (missing > 0) console.log(`missing:     ${missing} row(s) already have no file`)

  if (!apply) {
    console.log('\nDry run — nothing deleted. Re-run with --yes to apply.')
    if (renormalize) {
      console.log('--renormalize would also clear normalized_text on the affected chunks.')
    }
    return
  }

  // Rows first, then files: the same ordering as deleteBook. A failure
  // part-way through the unlinks leaves orphans, which is recoverable by
  // running this again; the other order can leave rows pointing at files that
  // are already gone, which serves 404s to a player that thinks they exist.
  // Deleted by the ids we just counted, so the rows removed and the files
  // removed are the same set by construction - no second WHERE clause to
  // drift out of step with the first.
  const ids = rows.map((row) => row.id)
  await sql`DELETE FROM audio_renditions WHERE id = ANY(${ids})`

  // Chunks carry their own generation state. Left at 'ready' with the audio
  // gone, a re-run would have nothing to reconcile against; left at 'failed'
  // with a stale attempt count, the runner's give-up logic starts part-spent.
  //
  // Only chunks with NO audio left in ANY voice. chunks.status is per chunk,
  // not per voice, so clearing one voice while another remains must not mark
  // a chunk pending that still has audio - it would report the book as
  // ungenerated and invite a pointless re-run.
  const chunkScope = bookId ? sql`AND book_id = ${bookId}` : sql``
  await sql`
    UPDATE chunks
    SET status = 'pending', attempts = 0, error_message = NULL
    WHERE NOT EXISTS (SELECT 1 FROM audio_renditions r WHERE r.chunk_id = chunks.id)
    ${chunkScope}
  `

  let renormalized = 0
  if (renormalize) {
    // Cleared alongside normalizerId, never on its own: that column exists to
    // say which normalizer produced the text beside it, so leaving it set
    // over a NULL text would be a claim about nothing.
    //
    // Scoped the same way as the status reset above - only chunks with no
    // audio left in any voice. Re-normalizing a chunk whose audio still
    // exists in another voice would leave that audio narrating text the
    // database no longer holds.
    const cleared = await sql`
      UPDATE chunks
      SET normalized_text = NULL, normalizer_id = NULL
      WHERE normalized_text IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM audio_renditions r WHERE r.chunk_id = chunks.id)
      ${chunkScope}
      RETURNING id
    `
    renormalized = cleared.length
  }

  // A book parked by a quota failure should not stay parked once the run it
  // failed on no longer exists.
  const bookScope = bookId ? sql`AND id = ${bookId}` : sql``
  await sql`UPDATE books SET status = 'ready' WHERE status = 'quota_exhausted' ${bookScope}`

  let positionsCleared = 0
  if (!keepPositions) {
    // A resume point is (chunkIndex, offsetMs) into audio that is about to
    // stop existing, and durations change between generations. Positions are
    // not voice-scoped, so only drop them for books left with no audio at
    // all - otherwise clearing one voice throws away the place you had
    // reached in another.
    const posScope = bookId ? sql`AND book_id = ${bookId}` : sql``
    const gone = await sql`
      DELETE FROM playback_positions
      WHERE NOT EXISTS (
        SELECT 1 FROM audio_renditions r
        JOIN chunks c ON c.id = r.chunk_id
        WHERE c.book_id = playback_positions.book_id
      )
      ${posScope}
      RETURNING book_id
    `
    positionsCleared = gone.length
  }

  let deleted = 0
  let failed = 0
  for (const row of rows) {
    const full = safeResolve(row.storage_key)
    if (!full) {
      failed += 1
      console.error(`refused (outside storage dir): ${row.storage_key}`)
      continue
    }
    try {
      await unlink(full)
      deleted += 1
    } catch (err) {
      if (err.code === 'ENOENT') continue
      failed += 1
      console.error(`could not delete ${row.storage_key}: ${err.message}`)
    }
  }

  await pruneEmptyDirs(path.join(storageRoot, 'renditions'))

  console.log(`\ndeleted:     ${deleted} file(s)`)
  if (failed > 0) console.log(`failed:      ${failed} — listed above, safe to re-run`)
  console.log(`freed:       ${(bytes / 1_048_576).toFixed(1)} MB`)
  // Reports what happened, not what was asked for: a book that still has
  // audio in another voice keeps its place, and saying otherwise would send
  // someone looking for a bug that is not there.
  console.log(
    keepPositions
      ? 'kept resume positions (--keep-positions)'
      : positionsCleared > 0
        ? `cleared ${positionsCleared} resume position(s)`
        : 'kept resume positions — every book still has audio',
  )
  if (renormalize) {
    console.log(
      renormalized > 0
        ? `re-normalize:  cleared normalized text on ${renormalized} chunk(s)`
        : 're-normalize:  nothing to clear — no chunk was left without audio',
    )
  }
}

/** Voice directories left behind otherwise accumulate across regenerations. */
async function pruneEmptyDirs(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.isDirectory()) await pruneEmptyDirs(path.join(dir, entry.name))
  }
  try {
    // rmdir, not rm: rm without `recursive` refuses a directory outright, so
    // the prune silently did nothing and every voice directory survived.
    if ((await readdir(dir)).length === 0) await rmdir(dir)
  } catch {
    /* not empty, or raced — leave it */
  }
}

try {
  await main()
} finally {
  await sql.end()
}
