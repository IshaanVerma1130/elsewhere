import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '../../middleware'
import { LOCALE_HEADER, localizedPath, splitLocalePath } from '../paths'

describe('translated public URLs', () => {
  // Only pages with translated copy get a prefixed twin. /fr/terms would be
  // the English terms twice, and /fr/library would be the signed-in app under
  // a second address: both must stay unrecognised so they answer 404.
  it('recognises /fr/pricing and /de/read/epub-online, and nothing that has no twin', () => {
    expect(splitLocalePath('/fr/pricing')).toEqual({ locale: 'fr', rest: '/pricing' })
    expect(splitLocalePath('/zh')).toEqual({ locale: 'zh', rest: '/' })
    expect(splitLocalePath('/de/read/epub-online')).toEqual({ locale: 'de', rest: '/read/epub-online' })
    for (const p of ['/fr/terms', '/fr/library', '/fr/store/book/84', '/en/pricing', '/frx', '/pricing']) {
      expect(splitLocalePath(p), p).toBeNull()
    }
  })

  it('writes the prefixed URL for a translated page, keeps the hash, and leaves other links alone', () => {
    expect(localizedPath('/', 'fr')).toBe('/fr')
    expect(localizedPath('/#compare', 'es')).toBe('/es#compare')
    expect(localizedPath('/read/epub-online', 'zh')).toBe('/zh/read/epub-online')
    expect(localizedPath('/pricing', 'en')).toBe('/pricing')
    expect(localizedPath('/terms', 'fr')).toBe('/terms')
    expect(localizedPath('/library', 'de')).toBe('/library')
  })
})

describe('middleware', () => {
  const run = (path: string, headers: Record<string, string> = {}) =>
    middleware(new NextRequest(`https://example.com${path}`, { headers }))
  // Request-header overrides travel as x-middleware-request-<name> on the response.
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`)

  it('rewrites /fr/pricing to /pricing and tells the app the language', () => {
    const res = run('/fr/pricing')
    expect(res.headers.get('x-middleware-rewrite')).toBe('https://example.com/pricing')
    expect(forwarded(res, LOCALE_HEADER)).toBe('fr')
  })

  // Cache poisoning: if a client could send x-locale itself, the French page
  // would be cached by the CDN at the English URL for everyone.
  it('drops an x-locale header a client sends to a plain URL', () => {
    const res = run('/', { [LOCALE_HEADER]: 'fr' })
    expect(res.headers.get('x-middleware-rewrite')).toBeNull()
    expect(res.headers.get('x-middleware-override-headers') ?? '').not.toContain(LOCALE_HEADER)
    expect(forwarded(res, LOCALE_HEADER)).toBeNull()
  })
})
