import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ArticlePage } from '@/components/site/ArticlePage'
import { BRAND } from '@/lib/brand'
import { findGuide, guideSlugs } from '@/lib/content/articles'

// A slug that is not in the table is a 404, not a render of nothing.
export const dynamicParams = false

export function generateStaticParams() {
  return guideSlugs.map((slug) => ({ slug }))
}

/* Own openGraph and twitter for the same reason as app/read/[slug]: metadata merges shallowly. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const guide = findGuide((await params).slug)
  if (!guide) return {}
  return {
    title: guide.title,
    description: guide.description,
    alternates: { canonical: `/guides/${guide.slug}` },
    openGraph: {
      title: `${guide.title} · ${BRAND.name}`,
      description: guide.description,
      type: 'article',
      images: [{ url: '/opengraph-image', width: 1200, height: 630 }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${guide.title} · ${BRAND.name}`,
      description: guide.description,
      images: ['/twitter-image'],
    },
  }
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const guide = findGuide((await params).slug)
  if (!guide) notFound()
  return <ArticlePage article={guide} />
}
