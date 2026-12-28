// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { previous, visit } from '../trail'

describe('the running head’s way back', () => {
  beforeEach(() => sessionStorage.clear())

  // Regression: there was no Back at all. From a book, Settings led only to
  // the Library, so returning to the book meant the shelf and the book again.
  it('goes back to the page this tab came from, and unwinds as it goes', () => {
    visit('/library')
    visit('/books/b1')
    visit('/settings')
    expect(previous()).toBe('/books/b1')

    // Going back to the book is a pop, not a new visit - otherwise Back
    // from the book would return to Settings and bounce between the two.
    visit('/books/b1')
    expect(previous()).toBe('/library')
  })
})
