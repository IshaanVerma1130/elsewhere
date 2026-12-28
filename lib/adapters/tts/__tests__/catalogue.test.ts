import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_VOICE_COUNT, LANGUAGE_COUNT, VOICE_COUNT, findCatalogueVoice } from '../catalogue'

const ROOT = path.resolve(__dirname, '../../../..')
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8')

// The multilingual voices landed while the public pages still said "11 English
// voices" in about thirty places, and nothing failed. The pages that cannot take
// a parameter hold the counts as text, so this reads them against the catalogue.
// The sample's caption looks its voice up by id. Looking in Piper's catalogue
// alone named nothing for a Supertonic sample, and the page fell back to plain
// words without a sign.
describe('sample voice lookup', () => {
  it('finds a voice in either catalogue by id, and nothing for an id neither has', () => {
    expect(findCatalogueVoice('supertonic-f2')?.name).toBe('Freya')
    expect(findCatalogueVoice('en_US-joe-medium')?.name).toBe('Joe')
    expect(findCatalogueVoice('no-such-voice')).toBeUndefined()
  })
})

describe('public voice claims', () => {
  it('state the catalogue’s own counts and no longer call the voices English only', () => {
    const copy = ['messages/en/landing.json', 'lib/content/articles.ts', 'lib/content/comparisons.ts', 'lib/site/machine-readable.ts']
      .map(read)
      .join('\n')
    expect(copy).toContain(`${VOICE_COUNT} voices in ${LANGUAGE_COUNT} languages`)
    expect(copy).toContain(`English has ${ENGLISH_VOICE_COUNT}`)
    expect(copy).not.toMatch(/\b(11|eleven) (english )?(neural )?voices|voices[^.]{0,30}english only|english-only voices|voices (are|speak) english/i)
  })
})
