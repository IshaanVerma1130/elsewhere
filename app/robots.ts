import type { MetadataRoute } from 'next'
import { AI_CRAWLERS, DISALLOWED_PATHS } from '@/lib/site/machine-readable'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

// Per request, like the sitemap: built at build time it read AUTH_URL from
// a build that has none, and production served a localhost Sitemap line.
export const dynamic = 'force-dynamic'

/**
 * The reader's own books are behind sign-in and a crawler cannot reach
 * them, but saying so explicitly keeps well-behaved bots off paths
 * that only ever answer a redirect.
 *
 * The AI crawlers get a group of their own with the same rules. A bot that
 * finds a group naming it ignores `*`, so the group has to repeat the
 * disallows; naming them at all is a statement that they are welcome, which
 * some read as more than the absence of a block. /ai.txt says the same.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: DISALLOWED_PATHS },
      { userAgent: AI_CRAWLERS, allow: '/', disallow: DISALLOWED_PATHS },
    ],
    sitemap: new URL('/sitemap.xml', BASE).toString(),
  }
}
