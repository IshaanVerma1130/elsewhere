import { describe, it, expect } from 'vitest'
import { collectNotes } from '../notes'

describe('collectNotes', () => {
  // A section whose body starts with a bare numbered link (no wrapping
  // block) walked up to node-html-parser's tagless root, whose localName
  // getter threw. foliate's open failed on the whole book, so its upload
  // fell back to the parser without markup and Upgrade formatting refused it.
  it('reads a numbered link that sits directly under the section root', () => {
    const notes = collectNotes([
      { href: 'a.xhtml', html: '<a href="b.xhtml#n1">1</a> text' },
      { href: 'b.xhtml', html: '<p id="n1">1. The note itself.</p>' },
    ])
    expect(notes).toBeInstanceOf(Map)
  })
})
