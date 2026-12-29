import type { MetadataRoute } from 'next'

/** A private library: nothing here is for a search engine. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } }
}
