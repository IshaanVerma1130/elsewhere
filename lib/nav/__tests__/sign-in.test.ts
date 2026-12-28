import { describe, it, expect } from 'vitest'
import { safeCallbackPath } from '../sign-in'

describe('safeCallbackPath', () => {
  // /signin?callbackUrl= is reachable by anyone now that the Store links to
  // it; honouring another origin would make sign-in an open redirect.
  it('returns to a path on this site and nowhere else', () => {
    expect(safeCallbackPath('/store/book/1342')).toBe('/store/book/1342')
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'store', undefined]) {
      expect(safeCallbackPath(bad)).toBe('/library')
    }
  })

  // A browser strips tabs and newlines from an address before reading it, so
  // "/<tab>/evil.example" passed as a path here and was followed to
  // evil.example.
  it('refuses control characters, which would turn a path into another site', () => {
    for (const bad of ['/\t/evil.example', '/\n/evil.example', '/\r\\evil.example']) {
      expect(safeCallbackPath(bad)).toBe('/library')
    }
  })
})
