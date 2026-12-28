import { describe, it, expect } from 'vitest'
import { books, chunks, audioRenditions, chapters } from '../schema'
import { getTableConfig } from 'drizzle-orm/pg-core'

describe('schema', () => {
  it('scopes books to a user', () => {
    const cfg = getTableConfig(books)
    expect(cfg.columns.map((c) => c.name)).toContain('user_id')
  })

  it('stores sentence offsets as jsonb on chunks', () => {
    const cfg = getTableConfig(chunks)
    const col = cfg.columns.find((c) => c.name === 'sentence_offsets')
    expect(col?.columnType).toBe('PgJsonb')
  })

  it('makes renditions unique per chunk, provider and voice', () => {
    const cfg = getTableConfig(audioRenditions)
    const names = cfg.uniqueConstraints.flatMap((u) => u.columns.map((c) => c.name))
    expect(names).toEqual(
      expect.arrayContaining(['chunk_id', 'provider_id', 'voice_id']),
    )
  })

  // Pins finding 4 of the whole-phase review: normalization runs once and is
  // persisted, and both degradations are silent (the Gemini normalizer
  // swallows errors and returns raw text; createNormalizer falls back to the
  // rules normalizer with no key), so the stored text must record which
  // normalizer produced it or a degraded stretch is impossible to find and
  // re-run. Nullable and additive: pre-existing rows genuinely do not know.
  it('records which normalizer produced a chunk\'s normalized text', () => {
    const cfg = getTableConfig(chunks)
    const col = cfg.columns.find((c) => c.name === 'normalizer_id')
    expect(col).toBeDefined()
    expect(col?.notNull).toBe(false)
  })

  // NULL means "the bytes are not on the server" - some browser's IndexedDB
  // holds them, and not necessarily this one. The row survives anyway because
  // durationMs is what buildTimeline uses to size a slot, so a device holding
  // no audio still renders a correctly proportioned scrubber instead of
  // falling back to the 18ms-per-character estimate.
  it('allows a rendition with no server storage key', () => {
    const cfg = getTableConfig(audioRenditions)
    const col = cfg.columns.find((c) => c.name === 'storage_key')
    expect(col).toBeDefined()
    expect(col?.notNull).toBe(false)
  })

  it('still requires a duration on every rendition', () => {
    // The one field a browser-held rendition must still report, because the
    // whole timeline is built by summing these across 448 chunks.
    const cfg = getTableConfig(audioRenditions)
    expect(cfg.columns.find((c) => c.name === 'duration_ms')?.notNull).toBe(true)
  })

  it('orders chapters within a book', () => {
    const cfg = getTableConfig(chapters)
    expect(cfg.columns.map((c) => c.name)).toContain('index')
  })
})
