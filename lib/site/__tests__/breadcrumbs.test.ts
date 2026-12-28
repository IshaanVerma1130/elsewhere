import { describe, expect, it } from 'vitest'
import { breadcrumbSchema } from '../breadcrumbs'

describe('breadcrumbSchema', () => {
  // Google drops a BreadcrumbList whose positions skip or whose linked crumbs
  // are not absolute URLs, and the last crumb (the page itself) must carry no
  // `item`. The trail is Elsewhere, then whatever the page passes.
  it('numbers the trail from 1, links every crumb but the last, and starts at the site', () => {
    const { itemListElement: list } = breadcrumbSchema([
      { name: 'Store', path: '/store' },
      { name: 'Frankenstein' },
    ])
    expect(list.map((c) => [c.position, c.name])).toEqual([
      [1, 'Elsewhere'],
      [2, 'Store'],
      [3, 'Frankenstein'],
    ])
    expect(list[0].item).toMatch(/^https?:\/\/[^/]+\/$/)
    expect(list[1].item).toMatch(/\/store$/)
    expect('item' in list[2]).toBe(false)
  })
})
