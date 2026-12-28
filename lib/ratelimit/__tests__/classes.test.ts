import { describe, it, expect } from 'vitest'
import { CLASSES } from '../classes'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../../..')

describe('what is limited', () => {
  it('never limits the generation loop', () => {
    // The runner reads ANY 429 as "park this run". A rate-limit 429
    // there would stop a twenty-minute generation and tell the reader
    // they had exhausted a quota they had not reached. This is the
    // exclusion a future change is most likely to undo by accident.
    for (const route of [
      'app/api/chunks/[id]/prepare/route.ts',
      'app/api/chunks/[id]/rendition/route.ts',
      'app/api/chunks/[id]/synthesize/route.ts',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, route), 'utf8')
      expect(src, route).not.toMatch(/limit:\s*'/)
    }
  })

  it('never limits image upload', () => {
    // One request per picture, and how many a book has is a property of
    // the EPUB, not a choice the reader made. A 429 here was swallowed
    // by putImage and the 429 on the next finalize deleted the whole
    // upload, so an illustrated book could not be added at all.
    const src = fs.readFileSync(path.join(ROOT, 'app/api/books/[id]/images/route.ts'), 'utf8')
    expect(src).not.toMatch(/limit:\s*'/)
    expect(Object.keys(CLASSES)).not.toContain('images')
  })

  it('gives every class a window and a limit', () => {
    for (const [name, c] of Object.entries(CLASSES)) {
      expect(c.limit, name).toBeGreaterThan(0)
      expect(c.windowSeconds, name).toBeGreaterThan(0)
    }
  })
})
