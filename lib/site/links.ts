import { FORMAT_PAGES, type FormatSlug } from '@/lib/landing/format-pages'
import { GUIDES } from '@/lib/content/articles'
import { COMPARISONS } from '@/lib/content/comparisons'

/**
 * Every public page a stranger, a search engine or an AI assistant should
 * know about, grouped the way the footer shows them.
 *
 * One table so the footer, /llms.txt and /llms-full.txt cannot drift: a page
 * added here is linked from every signed-out page and described to every
 * crawler at once. Only pages that answer a signed-out visitor belong here;
 * /library and the reader redirect to sign-in and would spend crawl budget
 * on a 302.
 *
 * `label` is the anchor text, so it says what the page is about rather
 * than "Learn more". `summary` is what /llms.txt says about it and is held
 * to the same rule as the format pages: nothing PRODUCT.md or the FAQ does
 * not already claim.
 */
export interface SiteLink {
  /** Names this link in the catalog (site.footer.links.<id>); the footer translates the label by it. */
  id: string
  href: string
  label: string
  summary: string
  /** A /read page: its translated title is the footer's label. */
  format?: FormatSlug
  /** An English-only page: `label` is the footer's label in every language. */
  plain?: boolean
}

export interface LinkGroup {
  /** Names this group in the catalog (site.footer.groups.<id>). */
  id: string
  heading: string
  links: SiteLink[]
}

const formatLink = (slug: FormatSlug): SiteLink => ({
  id: slug,
  format: slug,
  href: `/read/${slug}`,
  label: FORMAT_PAGES[slug].title,
  summary: FORMAT_PAGES[slug].description,
})

const articleLink = (base: string) => (g: (typeof GUIDES)[number]): SiteLink => ({
  id: g.slug,
  href: `/${base}/${g.slug}`,
  label: g.title,
  summary: g.description,
  plain: true,
})

export const SITE_LINKS: LinkGroup[] = [
  {
    id: 'product',
    heading: 'Product',
    links: [
      {
        id: 'home', href: '/',
        label: 'Online ebook reader',
        summary: 'What Elsewhere is, every format it opens, how narration is made, and the questions people ask first.',
      },
      {
        id: 'try', href: '/try',
        label: 'Try the read-along sample',
        summary: 'A narrated sample book that plays with word-by-word highlighting, with no account needed.',
      },
      {
        id: 'compare', href: '/#compare',
        label: 'How Elsewhere compares',
        summary: 'Elsewhere beside the reading and listening apps people already use, row by row, with the source for each claim.',
      },
      {
        id: 'pricing', href: '/pricing',
        label: 'Pricing',
        summary: 'The free plan and Member side by side: what each includes, and the price monthly or yearly.',
      },
      {
        id: 'signin', href: '/signin',
        label: 'Sign in with Google',
        summary: 'Sign in to add your own books.',
      },
    ],
  },
  {
    id: 'read',
    heading: 'Read online',
    links: (['epub-online', 'mobi-online', 'azw3-online', 'fb2-online', 'pdf-online', 'cbz-comics-online'] as const).map(
      formatLink,
    ),
  },
  {
    id: 'listen',
    heading: 'Listen',
    links: [
      ...(['epub-to-audiobook', 'read-aloud-ebooks'] as const).map(formatLink),
      {
        id: 'store', href: '/store',
        label: 'Free public-domain classics',
        summary: 'Project Gutenberg’s public-domain books, ready to add to a library, read and narrate.',
      },
    ],
  },
  {
    id: 'guides',
    heading: 'Guides',
    links: GUIDES.map(articleLink('guides')),
  },
  {
    id: 'compare',
    heading: 'Compare',
    links: COMPARISONS.map(articleLink('compare')),
  },
  {
    id: 'resources',
    heading: 'Resources',
    links: [
      { id: 'faq', href: '/#faq', label: 'Questions and answers', summary: 'Formats, narration, pricing, privacy and devices, answered.' },
      { id: 'changelog', href: '/changelog', label: 'Changelog', summary: 'What changed in each release of Elsewhere, newest first.' },
      { id: 'llms', href: '/llms.txt', label: 'For AI assistants', summary: 'This file: the site described for language models.' },
      { id: 'sitemap', href: '/sitemap.xml', label: 'Sitemap', summary: 'Every public page, including the most read free books.' },
    ],
  },
  {
    id: 'legal',
    heading: 'Legal',
    links: [
      { id: 'terms', href: '/terms', label: 'Terms of service', summary: 'The terms for using Elsewhere.' },
      { id: 'privacy', href: '/privacy', label: 'Privacy policy', summary: 'What is stored, where, and how to export or delete it.' },
      { id: 'refunds', href: '/refunds', label: 'Refund policy', summary: 'A refund on request within 14 days of the first payment, and what happens to the account after.' },
      { id: 'dmca', href: '/dmca', label: 'Copyright and DMCA', summary: 'How to report a copyright issue.' },
    ],
  },
]
