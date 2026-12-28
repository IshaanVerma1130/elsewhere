import { headers } from 'next/headers'
import type { Metadata } from 'next'
import { LOCALES, isLocale } from '@/i18n/config'
import { LOCALE_HEADER, hreflangOf, localizedPath } from '@/i18n/paths'

/**
 * The canonical and the hreflang set for a page that has a translated twin.
 *
 * The canonical is the URL the reader is on: /fr/pricing is its own
 * canonical, not a duplicate of /pricing. On a plain URL it is the plain
 * path whatever language the cookie says, because a crawler sends no cookie
 * and must meet one canonical. x-default is the plain path.
 */
export async function localeAlternates(path: string): Promise<NonNullable<Metadata['alternates']>> {
  const fromUrl = (await headers()).get(LOCALE_HEADER)
  const here = isLocale(fromUrl) ? fromUrl : 'en'
  return {
    canonical: localizedPath(path, here),
    languages: {
      ...Object.fromEntries(LOCALES.map((l) => [hreflangOf(l), localizedPath(path, l)])),
      'x-default': path,
    },
  }
}
