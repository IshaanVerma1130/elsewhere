// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { sanitizeStored } from '../clean'

const innerHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!
afterEach(() => {
  Object.defineProperty(Element.prototype, 'innerHTML', innerHtml)
})

describe('sanitizeStored', () => {
  // It parsed the stored markup into an element of the page before cleaning
  // it. A browser runs `<img onerror>` there, attached or not, so the handler
  // had already run by the time it was removed. jsdom loads no pictures, so
  // what is held here is where the raw markup gets parsed.
  it('never parses the raw markup in the live page, where its handlers would run', () => {
    const parsedLive: string[] = []
    Object.defineProperty(Element.prototype, 'innerHTML', {
      ...innerHtml,
      set(this: Element, value: string) {
        if (this.ownerDocument === document && value.includes('onerror')) parsedLive.push(value)
        innerHtml.set!.call(this, value)
      },
    })

    const clean = sanitizeStored('<section class="book-part"><p>hi</p><img src="x" onerror="alert(1)"></section>')

    expect(parsedLive).toEqual([])
    expect(clean).toBe('<section class="book-part"><p>hi</p><img></section>')
  })
})
