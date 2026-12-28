import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ArticlePage } from '@/components/site/ArticlePage'
import { BRAND } from '@/lib/brand'
import { findComparison, comparisonSlugs } from '@/lib/content/comparisons'

// A slug that is not in the table is a 404, not a render of nothing.
export const dynamicParams = false

export function generateStaticParams() {
  return comparisonSlugs.map((slug) => ({ slug }))
}

/* Own openGraph and twitter for the same reason as app/read/[slug]: metadata merges shallowly. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = findComparison((await params).slug)
  if (!page) return {}
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: `/compare/${page.slug}` },
    openGraph: {
      title: `${page.title} · ${BRAND.name}`,
      description: page.description,
      type: 'website',
      images: [{ url: '/opengraph-image', width: 1200, height: 630 }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${page.title} · ${BRAND.name}`,
      description: page.description,
      images: ['/twitter-image'],
    },
  }
}

export default async function ComparePage({ params }: { params: Promise<{ slug: string }> }) {
  const page = findComparison((await params).slug)
  if (!page) notFound()
  return <ArticlePage article={page} />
}
