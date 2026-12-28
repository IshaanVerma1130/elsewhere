import { BRAND } from '@/lib/brand'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

export interface Crumb {
  name: string
  /** Where the crumb goes. Left off on the page itself, which is the last crumb. */
  path?: string
}

/**
 * schema.org BreadcrumbList, so a search result can show the page's place
 * ("Elsewhere › Store › Frankenstein") instead of a bare URL. The site's own
 * name is always the first crumb. Names are English, like the FAQ schema
 * beside it: structured data is for crawlers, not for the reader's language.
 */
export function breadcrumbSchema(trail: readonly Crumb[]) {
  const crumbs: Crumb[] = [{ name: BRAND.name, path: '/' }, ...trail]
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: crumb.name,
      ...(crumb.path ? { item: new URL(crumb.path, BASE).toString() } : {}),
    })),
  }
}
