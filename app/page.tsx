import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { LandingV5 } from '@/components/landing/v5/LandingV5'
import { headers } from 'next/headers'
import { billingConfigured, paddlePublicConfig } from '@/lib/billing/config'
import { visitorCountry } from '@/lib/billing/visitor-country'
import { PaddleRetain } from '@/components/landing/PaddleRetain'
import { LandingStructuredData } from '@/components/landing/LandingStructuredData'
import { BRAND } from '@/lib/brand'
import { localeAlternates } from '@/lib/site/alternates'

// Reads the billing switch from the environment at request time, so it cannot be prerendered.
export const dynamic = 'force-dynamic'

/*
 * Landing-specific. These lived in app/layout.tsx, and Next merges metadata
 * shallowly, so /terms, /privacy and /dmca (which set only a title) inherited
 * this page's marketing openGraph and twitter blocks. The layout keeps a
 * site-wide default. `absolute` skips the layout's title template, which
 * would otherwise append the site name to a title that already has it.
 * The share card is drawn by app/opengraph-image.tsx (twitter-image.tsx re-exports it).
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing')
  const title = t('meta.title', { brand: BRAND.name })
  return {
  title: { absolute: title },
  description: t('meta.description'),
  alternates: await localeAlternates('/'),
  openGraph: {
    title,
    description: t('meta.ogDescription'),
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description: t('meta.twitterDescription'),
  },
  }
}

/**
 * The front door.
 *
 * This was a bare redirect to /library, which redirects a signed-out
 * visitor to /signin - so the first thing anyone arriving at the domain
 * met was an auth wall warning them about an allowlist. It then sent a
 * signed-in reader to their shelf, which made the page unreachable for
 * them. It reads no session now: everyone sees the page, and "Sign in"
 * is the way on. /signin sends a reader who is already signed in to the
 * library.
 *
 * The page is one scroll: the hero shows the real reader playing the
 * sample book, then eight sections, each a live piece of the real app
 * (read-along, the look of the page, the reader on a phone and a laptop,
 * highlights and notes, formats, books
 * as printed, the free Store, and taking the audio away). Then how it
 * compares with the apps people already use (#compare), the questions
 * (#faq) and the closing call to action, then the Notes the page's
 * numbered footnotes link to. The hero carries the page's h1.
 *
 * LegalFooter is not rendered here: app/layout.tsx already carries it on
 * every page, and Google's OAuth policy requires the privacy policy to be
 * reachable from the home page without signing in.
 */
export default async function Home() {
  const config = paddlePublicConfig()
  const billing = config ? { config, country: visitorCountry(await headers()) } : undefined
  return (
    <>
      <LandingStructuredData />
      <LandingV5 billingOn={billingConfigured()} billing={billing} />
      <PaddleRetain config={config} />
    </>
  )
}
