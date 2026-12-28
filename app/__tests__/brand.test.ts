import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/*
 * The product's name lives in lib/brand.ts so a rename is one edit. What
 * must NOT follow a rename is anything already stored on a reader's device:
 * the audio database is opened by name, and a new name opens an empty one.
 * That loss is silent - nothing errors, the audio is simply gone - so the
 * line is held here rather than left to a comment.
 */
const DATA_LAYERS = ['lib/audio', 'lib/player', 'lib/storage', 'lib/synthesis', 'stores', 'hooks']

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === '__tests__') return []
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

describe('brand constants', () => {
  it('stay out of the code that names stored audio, so a rename cannot orphan it', () => {
    const importers = DATA_LAYERS.flatMap(sources).filter((p) => readFileSync(p, 'utf8').includes('@/lib/brand'))
    expect(importers).toEqual([])
    expect(readFileSync('lib/audio/browser-store.ts', 'utf8')).toContain("const DB_NAME = 'audiobook-audio'")
  })
})
