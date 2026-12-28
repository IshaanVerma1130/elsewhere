import { describe, it, expect } from 'vitest'
import { alignClassesFromCss, headingClassesFromCss, markClassesFromCss } from '../css'

describe('headingClassesFromCss', () => {
  it('ranks the oversized classes into three levels', () => {
    // The shape a Calibre conversion produces: meaningless names, and the
    // only thing separating a heading from a paragraph is the size.
    const levels = headingClassesFromCss([
      `.calibre2 { font-size: 1.83333em; line-height: 1.2 }
       .calibre5 { font-size: 1.29167em; line-height: 1.2 }
       .calibre18 { font-size: 1.2em }
       .calibre10 { font-size: 0.75em }
       .calibre17 { font-size: 0.83333em }
       .calibre { display: block; font-size: 1em }`,
    ])
    expect(levels.get('calibre2')).toBe('h1')
    expect(levels.get('calibre5')).toBe('h2')
    expect(levels.get('calibre18')).toBe('h3')
    // Body size and below are not headings, whatever else they are.
    expect(levels.has('calibre')).toBe(false)
    expect(levels.has('calibre10')).toBe(false)
    expect(levels.has('calibre17')).toBe(false)
  })

  it('keeps only the three largest steps', () => {
    const levels = headingClassesFromCss([
      '.a{font-size:2em}.b{font-size:1.8em}.c{font-size:1.5em}.d{font-size:1.1em}',
    ])
    expect([levels.get('a'), levels.get('b'), levels.get('c')]).toEqual(['h1', 'h2', 'h3'])
    expect(levels.has('d')).toBe(false)
  })

  it('treats sizes a rounding apart as one level', () => {
    // Otherwise two of the three levels are spent saying the same thing.
    const levels = headingClassesFromCss([
      '.a{font-size:1.5em}.b{font-size:1.501em}.c{font-size:1.3em}.d{font-size:1.1em}',
    ])
    expect(levels.get('a')).toBe('h1')
    expect(levels.get('b')).toBe('h1')
    expect(levels.get('c')).toBe('h2')
    expect(levels.get('d')).toBe('h3')
  })

  it('gives every class in a compound or grouped selector the size', () => {
    const levels = headingClassesFromCss(['.head, p.title span.big { font-size: 1.4em }'])
    expect(levels.get('head')).toBe('h1')
    expect(levels.get('title')).toBe('h1')
    expect(levels.get('big')).toBe('h1')
  })

  it('ignores a commented-out rule', () => {
    const levels = headingClassesFromCss(['/* .old { font-size: 3em } */ .new { font-size: 1.4em }'])
    expect(levels.has('old')).toBe(false)
    expect(levels.get('new')).toBe('h1')
  })

  it('reads only relative units', () => {
    // pt and px appear mostly in page setup, and there is no base size here
    // to compare them against. A book sized that way yields no levels and
    // falls back to the extractor's other signals.
    expect(headingClassesFromCss(['.a{font-size:18pt}.b{font-size:24px}']).size).toBe(0)
    expect(headingClassesFromCss(['.a{font-size:1.4rem}']).get('a')).toBe('h1')
  })

  it('takes the largest when a class is sized twice', () => {
    expect(headingClassesFromCss(['.a{font-size:1.1em}', '.a{font-size:2em}']).get('a')).toBe('h1')
  })

  it('says nothing about a book with no oversized classes', () => {
    expect(headingClassesFromCss(['.a{color:red}.b{font-size:1em}']).size).toBe(0)
  })
})

describe('font sizes written as percentages', () => {
  it('reads them as the relative measure they are', () => {
    // One book in ten sized its entire ladder in %, with no em anywhere,
    // so the whole stylesheet was invisible and only its real heading tags
    // came through.
    const levels = headingClassesFromCss([
      '.a{font-size:150%}.b{font-size:125%}.c{font-size:110%}.d{font-size:100%}.e{font-size:80%}',
    ])
    expect([levels.get('a'), levels.get('b'), levels.get('c')]).toEqual(['h1', 'h2', 'h3'])
    // 100% is body size, not a heading.
    expect(levels.has('d')).toBe(false)
    expect(levels.has('e')).toBe(false)
  })

  it('ranks a percentage and an em on the same ladder', () => {
    const levels = headingClassesFromCss(['.a{font-size:2em}.b{font-size:150%}'])
    expect(levels.get('a')).toBe('h1')
    expect(levels.get('b')).toBe('h2')
  })
})

describe('markClassesFromCss', () => {
  it('names the classes a stylesheet sets in small caps, underlined or raised', () => {
    const classes = markClassesFromCss([
      '.text_3 { font-variant: small-caps } .text_5, p .u2 { text-decoration: underline } .fn { vertical-align: super; font-size: .7em } .plain { color: red }',
    ])
    expect(Object.fromEntries(classes)).toEqual({ text_3: 'smallcaps', text_5: 'underline', u2: 'underline', fn: 'sup' })
  })
})

describe('alignClassesFromCss', () => {
  it('names centred and right-set classes, not justified ones', () => {
    // `.poem hgroup p` centres the heading group's paragraphs, not the poem.
    const classes = alignClassesFromCss([
      '.center { text-align: center } .right, .src { text-align:right } .body { text-align: justify } .poem hgroup p { text-align: center }',
    ])
    expect(Object.fromEntries(classes)).toEqual({ center: 'center', right: 'right', src: 'right', body: 'start' })
  })
})
