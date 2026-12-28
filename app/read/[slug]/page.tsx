import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { FormatPage } from '@/components/landing/FormatPage'
import { FORMAT_SLUGS, isFormatSlug } from '@/lib/landing/format-pages'
import { BRAND } from '@/lib/brand'
import { localeAlternates } from '@/lib/site/alternates'

// A slug that is not in the table is a 404, not a render of nothing.
export const dynamicParams = false

export function generateStaticParams() {
  return FORMAT_SLUGS.map((slug) => ({ slug }))
}

/*
 * Like the landing page, these set their own openGraph and twitter: Next merges
 * metadata shallowly, so the layout's block would otherwise be replaced whole.
 * That replaces the file-convention share card too, so it is named here
 * (app/opengraph-image.tsx, twitter-image.tsx); without it these pages
 * unfurl as bare links.
 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  if (!isFormatSlug(slug)) return {}
  const t = await getTranslations('landing')
  const title = t(`formatPages.${slug}.title`)
  const description = t(`formatPages.${slug}.description`)
  return {
    title,
    description,
    alternates: await localeAlternates(`/read/${slug}`),
    openGraph: {
      title: `${title} · ${BRAND.name}`,
      description,
      type: 'website',
      images: [{ url: '/opengraph-image', width: 1200, height: 630 }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} · ${BRAND.name}`,
      description,
      images: ['/twitter-image'],
    },
  }
}

export default async function ReadPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  if (!isFormatSlug(slug)) notFound()
  return <FormatPage slug={slug} />
}
