import { describe, it, expect } from 'vitest'
import { surveyBook } from '../survey'

describe('surveyBook', () => {
  it('reports only the formatting the extractor does not read as lost', () => {
    // The report is a to-do list, so its one decision is which features
    // land on it: a tag or a class the extractor handles must not.
    const css = ['.sc { font-variant: small-caps } .red { color: #c00 }']
    const html =
      '<html><head><title>T</title></head><body><p>A <em>b</em> <abbr>CSS</abbr> ' +
      '<span class="sc">Rome</span> <span class="red">alarm</span></p></body></html>'
    const status = Object.fromEntries(
      surveyBook([{ file: 'a.xhtml', html }], css).map((f) => [`${f.kind} ${f.name}`, f.status]),
    )
    expect(status['tag em']).toBe('rendered')
    expect(status['tag abbr']).toBe('flattened')
    expect(status['style font-variant: small-caps']).toBe('rendered')
    expect(status['style color']).toBe('ignored')
    expect(status['tag title']).toBeUndefined()
  })
})
