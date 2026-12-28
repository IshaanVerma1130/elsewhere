import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalAudioStorage } from '@/lib/adapters/storage/local'
import { R2AudioStorage } from '@/lib/adapters/storage/r2'
import { copyStorage } from '../copy-to-r2'

/** A bucket in a Map, behind a recording fetchImpl: only HEAD, PUT and list. */
function fakeBucket(initial: Record<string, number>) {
  const sizes = new Map(Object.entries(initial))
  const puts: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const req = input as Request
    const url = new URL(req.url)
    const key = url.pathname.split('/').slice(2).join('/')
    if (req.method === 'PUT') {
      puts.push(key)
      sizes.set(key, (await req.arrayBuffer()).byteLength)
      return new Response(null, { status: 200 })
    }
    if (req.method === 'HEAD') {
      return sizes.has(key)
        ? new Response(null, { status: 200, headers: { 'content-length': String(sizes.get(key)) } })
        : new Response(null, { status: 404 })
    }
    throw new Error(`unexpected ${req.method}`)
  }) as typeof fetch
  const cfg = { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'b' }
  return { puts, r2: new R2AudioStorage(cfg, fetchImpl, { retryDelayMs: 0 }) }
}

describe('copyStorage', () => {
  let root: string
  let local: LocalAudioStorage
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'copy-r2-'))
    local = new LocalAudioStorage(root)
    await local.put('renditions/stale.mp3', new Uint8Array(5), 'audio/mpeg')
    await local.put('renditions/new.mp3', new Uint8Array(7), 'audio/mpeg')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  // Rendition keys are deterministic, so after cutover the bucket can hold a
  // NEWER object under a key the volume still has an older copy of. The
  // second copy pass (--missing-only) must never write over it: it reports
  // the difference and leaves it.
  it('with missingOnly, never overwrites a key already in the bucket and reports the difference', async () => {
    const { puts, r2 } = fakeBucket({ 'renditions/stale.mp3': 9 })
    const result = await copyStorage(local, r2, { missingOnly: true })
    expect(puts).toEqual(['renditions/new.mp3'])
    expect(result.copied).toBe(1)
    expect(result.mismatches.map((m) => m.key)).toEqual(['renditions/stale.mp3'])
  })

  it('by default repairs a key whose size differs, and a re-run copies nothing', async () => {
    const { puts, r2 } = fakeBucket({ 'renditions/stale.mp3': 9 })
    const first = await copyStorage(local, r2, {})
    expect(first).toMatchObject({ copied: 2, verified: 2, mismatches: [] })
    puts.length = 0
    expect(await copyStorage(local, r2, {})).toMatchObject({ copied: 0, verified: 2 })
    expect(puts).toEqual([])
  })
})
