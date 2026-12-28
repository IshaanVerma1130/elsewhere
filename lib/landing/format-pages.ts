import en from '@/messages/en/landing.json'

/**
 * The pages under /read/<slug>: one per file format and one per job someone
 * searches for ("epub to audiobook", "read aloud ebook").
 *
 * A table, not a page per file, so a new format is one entry and the route,
 * the sitemap and the cross-links all follow. Every claim is one the landing
 * page's FAQ and footnotes already make (components/landing/faq-content.ts,
 * notes/notes.ts) or PRODUCT.md records; a limit changed there changes here.
 * There is no testimonial, count or ranking in any entry, deliberately.
 *
 * The words live in messages/en/landing.json under `formatPages.<slug>`; the
 * page renders them in the reader's language. This table keeps the slugs,
 * the support statuses and the cross-links, and builds the English text
 * /llms-full.txt and the structured data read, which stay English.
 *
 * The one place these pages talk about price is the free-plan sentence in
 * each entry. There is a free plan and a paid Member plan, so no entry says
 * "free forever" or "no subscription".
 */

export const FORMAT_SLUGS = [
  'epub-online',
  'mobi-online',
  'azw3-online',
  'fb2-online',
  'pdf-online',
  'cbz-comics-online',
  'epub-to-audiobook',
  'read-aloud-ebooks',
] as const

export type FormatSlug = (typeof FORMAT_SLUGS)[number]

export type Support = 'yes' | 'no'

export interface FormatPage {
  /** Metadata title; the layout appends the site name. */
  title: string
  /** Metadata description, under ~160 characters. */
  description: string
  h1: string
  lede: string
  /** What the reader does with this kind of file. A row is left out, not marked, when it is not known. */
  support: { label: string; status: Support }[]
  sections: { heading: string; body: string[] }[]
  faq: { q: string; a: string }[]
  related: FormatSlug[]
}

const SHAPE: Record<FormatSlug, { status: Support[]; related: FormatSlug[] }> = {
  'epub-online': { status: ['yes', 'yes', 'yes'], related: ['epub-to-audiobook', 'read-aloud-ebooks', 'mobi-online'] },
  'mobi-online': { status: ['yes', 'yes', 'yes'], related: ['azw3-online', 'epub-online', 'epub-to-audiobook'] },
  'azw3-online': { status: ['yes', 'yes', 'yes'], related: ['mobi-online', 'epub-online', 'epub-to-audiobook'] },
  'fb2-online': { status: ['yes', 'yes', 'yes'], related: ['epub-online', 'mobi-online', 'read-aloud-ebooks'] },
  'pdf-online': { status: ['yes', 'yes'], related: ['epub-online', 'epub-to-audiobook', 'read-aloud-ebooks'] },
  'cbz-comics-online': { status: ['yes', 'no'], related: ['epub-online', 'pdf-online', 'mobi-online'] },
  'epub-to-audiobook': { status: ['yes', 'yes', 'yes'], related: ['read-aloud-ebooks', 'epub-online', 'pdf-online'] },
  'read-aloud-ebooks': { status: ['yes', 'yes', 'yes'], related: ['epub-to-audiobook', 'epub-online', 'fb2-online'] },
}

/** The catalog's ids for one page's rows, in order, so a page can ask for each by key. */
export function formatKeys(slug: FormatSlug) {
  const page = en.formatPages[slug]
  return {
    support: Object.keys(page.support).map((id, i) => ({ id, status: SHAPE[slug].status[i] })),
    sections: Object.entries(page.sections).map(([id, s]) => ({ id, body: Object.keys(s.body) })),
    faq: Object.keys(page.faq),
  }
}

function english(slug: FormatSlug): FormatPage {
  const page = en.formatPages[slug]
  const { status, related } = SHAPE[slug]
  return {
    title: page.title,
    description: page.description,
    h1: page.h1,
    lede: page.lede,
    support: Object.values(page.support).map((label, i) => ({ label, status: status[i] })),
    sections: Object.values(page.sections).map((s) => ({ heading: s.heading, body: Object.values(s.body) })),
    faq: Object.values(page.faq).map(({ q, a }) => ({ q, a })),
    related,
  }
}

export const FORMAT_PAGES = Object.fromEntries(FORMAT_SLUGS.map((slug) => [slug, english(slug)])) as Record<
  FormatSlug,
  FormatPage
>

export function isFormatSlug(value: string): value is FormatSlug {
  return (FORMAT_SLUGS as readonly string[]).includes(value)
}
