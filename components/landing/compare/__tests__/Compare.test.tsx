import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { Compare } from '../Compare'
import { PRODUCTS, SOURCES } from '../data'

describe('Compare', () => {
  it('is a sourced table of every product, with its sources', () => {
    // The table is the whole comparison for every visitor, so a product or
    // row missing from it is missing for everyone.
    // jsdom has no matchMedia; Compare asks it whether it is on a phone.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    render(<Compare />)

    const section = screen.getByRole('region', { name: 'How it compares.' })
    expect(section.id).toBe('compare')

    const table = within(section).getByRole('table')
    const cols = within(table).getAllByRole('columnheader').map((th) => th.textContent)
    for (const p of PRODUCTS) expect(cols).toContain(p.name)
    // "Prices and features as of …" points at a disclosure that lists
    // every source as a link a reader can follow.
    const sources = within(section).getByRole('group')
    const hrefs = within(sources).getAllByRole('link', { hidden: true }).map((a) => a.getAttribute('href'))
    for (const s of SOURCES) expect(hrefs).toContain(s.url)
    expect(within(section).getByRole('link', { name: /sources/i }).getAttribute('href')).toBe(`#${sources.id}`)
  })
})
