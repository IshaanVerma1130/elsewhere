import { describe, it, expect } from 'vitest'
import { findUrls } from '../links'

const linked = (text: string) => findUrls(text).map((u) => [text.slice(u.start, u.end), u.href])

describe('findUrls', () => {
  it('ends an address where the sentence takes over, but keeps brackets the address opened', () => {
    expect(linked('See https://example.com/a. Or (www.example.org/b), and https://en.wikipedia.org/wiki/Mercury_(planet).')).toEqual([
      ['https://example.com/a', 'https://example.com/a'],
      ['www.example.org/b', 'https://www.example.org/b'],
      ['https://en.wikipedia.org/wiki/Mercury_(planet)', 'https://en.wikipedia.org/wiki/Mercury_(planet)'],
    ])
  })

  it('links nothing but web addresses', () => {
    expect(linked('javascript:alert(1) data:text/html,x mailto:a@b.co www. http://localhost ftp://example.com')).toEqual([])
  })
})
