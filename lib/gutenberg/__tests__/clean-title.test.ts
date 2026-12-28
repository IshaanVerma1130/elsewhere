import { describe, expect, it } from 'vitest'
import { cleanTitle } from '../gutendex'

describe('cleanTitle', () => {
  // Gutendex hands over the catalogue's MARC subfield code verbatim, so
  // /store/book/74629 was titled "The Musgrave controversy : $b being a
  // collection..." while gutenberg.org shows it without the "$b".
  it('drops a MARC subfield marker but not a dollar amount', () => {
    expect(cleanTitle('The Musgrave controversy : $b being a collection of papers')).toBe(
      'The Musgrave controversy : being a collection of papers',
    )
    expect(cleanTitle('The $30,000 Bequest')).toBe('The $30,000 Bequest')
    expect(cleanTitle('$1,000 a Plate')).toBe('$1,000 a Plate')
  })
})
