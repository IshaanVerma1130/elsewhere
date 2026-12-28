import { DEFAULT_LOCALE, LOCALES, type Locale } from './config'

/**
 * Crawlable URLs for the translated public pages: /fr, /de/read/epub-online.
 *
 * English stays on the plain path. Only pages whose copy is actually
 * translated get a prefixed twin (the landing page, the sample, pricing and
 * the /read pages); the legal pages, the changelog and the guides are
 * English whatever the interface language, so a prefixed copy would be a
 * duplicate. Everything in the app (library, reader, Store, sign-in) keeps
 * its one URL and follows the reader's saved language.
 *
 * Pure strings, no Node: middleware.ts imports this on the edge.
 */

/** The languages that live under a prefix. */
export const PREFIXED_LOCALES = LOCALES.filter((l) => l !== DEFAULT_LOCALE) as Exclude<Locale, 'en'>[]

/** hreflang for a language: Simplified Chinese is zh-Hans, the others are their bare codes. */
export const hreflangOf = (locale: string): string => (locale === 'zh' ? 'zh-Hans' : locale)

/** Set by middleware.ts alone, from the URL. Never trust it from a client: middleware overwrites it on every page request. */
export const LOCALE_HEADER = 'x-locale'

const FIXED = new Set(['/', '/try', '/pricing'])
const READ = /^\/read\/[a-z0-9-]+$/

/** Is this plain path one that has a translated twin? */
export function isLocalizable(path: string): boolean {
  return FIXED.has(path) || READ.test(path)
}

/** `/fr/pricing` is French and `/pricing`; anything else is null. */
export function splitLocalePath(pathname: string): { locale: Exclude<Locale, 'en'>; rest: string } | null {
  const m = /^\/(fr|de|es|zh)(\/.*)?$/.exec(pathname)
  if (!m) return null
  const rest = m[2] ?? '/'
  return isLocalizable(rest) ? { locale: m[1] as Exclude<Locale, 'en'>, rest } : null
}

/** The URL of a plain path in a language: unchanged for English and for a page with no twin. Keeps a `#hash` or `?query`. */
export function localizedPath(href: string, locale: string): string {
  if (locale === DEFAULT_LOCALE || !PREFIXED_LOCALES.includes(locale as Exclude<Locale, 'en'>)) return href
  const cut = href.search(/[#?]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const tail = cut === -1 ? '' : href.slice(cut)
  if (!isLocalizable(path)) return href
  return `/${locale}${path === '/' ? '' : path}${tail}`
}
