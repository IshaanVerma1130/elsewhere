import { describe, it, expect } from 'vitest'
import { DEFAULT_QUERY, parseBookId, parseStorePage, parseStoreQuery, storeQueryString, toGutendexParams } from '../store-query'

const p = (s: string) => parseStoreQuery(new URLSearchParams(s))

describe('the Store query', () => {
  it('turns every filter into the Gutendex parameter that does it', () => {
    const q = p('q=Sherlock Holmes&genre=crime-mystery&lang=en,fr&from=-500&to=1900&sort=newest')!
    const g = toGutendexParams(q, 2)
    expect(Object.fromEntries(g)).toEqual({
      search: 'sherlock holmes',
      topic: 'Category: Crime, Thrillers and Mystery',
      languages: 'en,fr',
      author_year_start: '-500',
      author_year_end: '1900',
      sort: 'descending',
      copyright: 'false',
      mime_type: 'application/epub+zip',
      page: '2',
    })
    // And back to the same URL, so Back and shared links land on it.
    expect(p(storeQueryString(q))).toEqual(q)
  })

  it('reads an absent language as English and "any" as every language', () => {
    expect(p('')).toEqual(DEFAULT_QUERY)
    expect(DEFAULT_QUERY.langs).toEqual(['en'])
    expect(p('lang=any')!.langs).toEqual([])
    expect(toGutendexParams(p('lang=any')!, 1).has('languages')).toBe(false)
  })

  it('takes a subject in place of a genre, never both', () => {
    const q = p('subject=Detective and mystery stories')!
    expect(toGutendexParams(q, 1).get('topic')).toBe('Detective and mystery stories')
    expect(p('genre=poetry&subject=Whales')).toBeNull()
  })

  it('refuses what it cannot honour rather than guessing', () => {
    expect(p('lang=xx')).toBeNull() // not a language the Store offers
    expect(p('genre=not-a-genre')).toBeNull()
    expect(p('from=1900&to=1800')).toBeNull() // backwards
    expect(p('from=-9999')).toBeNull() // out of range
    expect(p(`q=${'a'.repeat(101)}`)).toBeNull()
    expect(p('sort=title')).toBeNull() // Gutendex cannot sort A-Z
  })

  // Regression: DELETE /api/want-to-read/3000000000 answered 500 - the id
  // passed Number.isInteger and then overflowed Postgres's integer.
  it('takes only ids Postgres can hold and pages Gutendex will serve', () => {
    expect(parseBookId('84')).toBe(84)
    expect(parseBookId('3000000000')).toBeNull()
    expect(parseBookId('0')).toBeNull()
    expect(parseBookId('1e3')).toBeNull()
    expect(parseStorePage(null)).toBe(1)
    expect(parseStorePage('500')).toBe(500)
    expect(parseStorePage('501')).toBeNull()
  })
})
