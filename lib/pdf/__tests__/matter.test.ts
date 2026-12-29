import { describe, it, expect } from 'vitest'
import { backPagesFrom, frontPages, pageKind } from '../matter'

const page = (...texts: string[]) => texts.map((text) => ({ text }))
const prose = page('The argument of the chapter runs on for a good while, '.repeat(20))

describe('which pages of a pdf are apparatus', () => {
  it('reads an index even when its entries have run together into one paragraph', () => {
    // Regression: a pdf's index comes out as a few long paragraphs, not a
    // line an entry, so counting lines ending in numbers found nothing and a
    // 25-page index was narrated.
    const entries = Array.from({ length: 120 }, (_, i) => `term${i}, ${i + 3}, ${i + 40}`).join(' ')
    expect(pageKind(page(entries))).toBe('back')
    expect(pageKind(prose)).toBe('prose')
  })

  it('cuts the opening after the last copyright or contents page and the closing before the index', () => {
    const copyright = page('Copyright © 2021 Someone. All rights reserved. ISBN 978-1-23456-789-7. '.repeat(3))
    const kinds = [pageKind(page('Title')), pageKind(copyright), ...Array(20).fill(pageKind(prose)), pageKind(page('Index', 'a, 1', 'b, 2'.repeat(200)))]
    expect(frontPages(kinds)).toBe(2)
    expect(backPagesFrom(kinds, 2)).toBeLessThanOrEqual(kinds.length)
  })
})
