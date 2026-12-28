import { FAQS } from '@/components/landing/faq-content'
import { AS_OF, PRODUCTS, ROWS, SOURCES } from '@/components/landing/compare/data'
import { BRAND } from '@/lib/brand'
import { FORMAT_PAGES, FORMAT_SLUGS } from '@/lib/landing/format-pages'
import { GUIDES, type Article } from '@/lib/content/articles'
import { COMPARISONS } from '@/lib/content/comparisons'
import { LEGAL } from '@/lib/legal'
import { SITE_LINKS } from './links'

/**
 * /llms.txt, /llms-full.txt and /ai.txt: the site described for language
 * models and the crawlers that feed them.
 *
 * Built from the same tables the pages render (SITE_LINKS, FORMAT_PAGES,
 * FAQS), so an answer engine is never told something the site no longer
 * says. Every claim in the summary is one PRODUCT.md or the FAQ already
 * makes; there is no testimonial, count or ranking, and none may be added.
 */

/** Behind sign-in: they only ever answer a redirect, so no crawler is invited in. */
export const PRIVATE_PATHS = ['/api/', '/library', '/books/', '/settings', '/logs', '/account', '/support', '/welcome', '/signin']

/**
 * Public pages with no end: every subject, author and genre link on a book
 * page is its own /store?... URL that canonicalises to /store. Search
 * Console listed ~1,700 of them as duplicates, crawled in place of real
 * pages, and Project Gutenberg's subjects are unbounded. /store itself and
 * every /store/book, /author and /list page stay crawlable.
 */
export const CRAWL_TRAPS = ['/store?']

/** Everything a robots.txt group disallows. */
export const DISALLOWED_PATHS = [...PRIVATE_PATHS, ...CRAWL_TRAPS]

/**
 * The AI crawlers named explicitly in robots.txt and ai.txt. Search and
 * answer engines (OAI-SearchBot, Claude-SearchBot, PerplexityBot) cite what
 * they fetch; the training crawlers (GPTBot, ClaudeBot, Google-Extended,
 * CCBot) are allowed too, so the public pages are what a model already
 * knows about the product. The *-User agents fetch a page because a person
 * asked about it.
 */
export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
]

const SUMMARY =
  `${BRAND.name} is an online reader for the DRM-free books you already own: EPUB, MOBI, AZW3, FB2, PDF and CBZ/CBR comics, read in the browser with highlights, notes and your place kept across devices. Any book with text can be narrated by one of 75 neural voices in 24 languages that run in your own browser, with the spoken word highlighted as it is read, and exported as an M4B audiobook with chapters.`

const FACTS = [
  'Who it is for: people with DRM-free ebooks who want to read on any device and listen along, or turn an EPUB into an audiobook, without buying narration per book.',
  'Narration is generated in the reader’s browser, on the device’s processor (ten English voices use its graphics card instead), by local voice models. It is not a cloud text-to-speech service, so there is no per-book or per-character narration cost.',
  'Voices: 75 neural voices in 24 languages. English has 25, with US and UK accents; the others speak Bulgarian, Bengali, Catalan, Czech, German, Greek, Spanish, Estonian, Finnish, French, Hungarian, Italian, Kazakh, Nepali, Dutch, Norwegian, Polish, Portuguese, Romanian, Russian, Slovak, Swedish and Ukrainian. The app recognises the book’s language and offers the voices for it.',
  'Read-along: the spoken sentence is lit and the spoken word is underlined over the book’s own formatting, which is kept as printed (footnotes, tables, maths).',
  'Formats: EPUB, MOBI, AZW3, FB2 and PDF are read, narrated and annotated. CBZ and CBR comics can be read but not narrated. Kindle-store books locked with Amazon DRM do not open.',
  'Free books: Project Gutenberg’s public-domain catalogue can be browsed and added from the Store.',
  'Price: there is a free plan, and Member is $6 a month or $60 a year (two months free). Free holds 5 books, 20 hours of narration a month and 1 GB of audio in the cloud; Member has unlimited books and narration and 20 GB.',
  'Reading: scroll anywhere, turn one page at a time, or open a two-page spread on a larger screen. Highlights (five colours and an underline) and notes are kept with your place on every device you sign in on.',
  'Spoken formulas: a formula is read as the sentence it is, in its place in the text.',
  'Browsers: reading and listening work in any modern browser. Making narration needs a recent browser, Safari included.',
  'Export: a narrated book exports as one M4B audiobook with chapter markers, on every plan. It plays offline in audiobook apps and VLC.',
  'Limits: it opens DRM-free books only, voices outside English read numbers and abbreviations as written, the voice is an AI voice and not a human narrator, and the app itself needs a connection (there is no offline mode for the app; an exported M4B plays offline).',
  'Sign-in is with a Google account.',
]

const abs = (base: string, href: string) => new URL(href, base).toString()

/** The llms.txt standard: H1, blockquote summary, prose, then H2 link lists. */
export function llmsTxt(base: string): string {
  const groups = SITE_LINKS.map(
    (group) =>
      `## ${group.heading}\n\n` +
      group.links
        .filter((link) => link.href !== '/llms.txt')
        .map((link) => `- [${link.label}](${abs(base, link.href)}): ${link.summary}`)
        .join('\n'),
  )
  return [
    `# ${BRAND.name}`,
    `> ${SUMMARY}`,
    FACTS.map((fact) => `- ${fact}`).join('\n'),
    ...groups,
    `## Optional\n\n- [Full text for language models](${abs(base, '/llms-full.txt')}): every public page's copy and the full FAQ in one Markdown file.\n- [Contact](mailto:${LEGAL.email}): ${LEGAL.email}`,
  ].join('\n\n') + '\n'
}

/** llms.txt followed by the full copy of every public page, so one fetch answers most questions. */
export function llmsFullTxt(base: string): string {
  const faq = FAQS.map(({ q, a }) => `### ${q}\n\n${a}`).join('\n\n')
  const pages = FORMAT_SLUGS.map((slug) => {
    const page = FORMAT_PAGES[slug]
    return [
      `## ${page.h1}`,
      `Source: ${abs(base, `/read/${slug}`)}`,
      page.lede,
      ...page.sections.map((s) => `### ${s.heading}\n\n${s.body.join('\n\n')}`),
      ...page.faq.map(({ q, a }) => `### ${q}\n\n${a}`),
    ].join('\n\n')
  })
  const article = (kind: string) => (a: Article) =>
    [
      `## ${a.h1}`,
      `Source: ${abs(base, `/${kind}/${a.slug}`)}`,
      a.lede,
      ...(a.table
        ? [
            `### Side by side (${a.table.theirs}, read ${a.table.asOf})\n\n${a.table.rows
              .map((r) => `- ${r.label}. Elsewhere: ${r.ours} ${a.table!.theirs}: ${r.theirs}`)
              .join('\n')}`,
          ]
        : []),
      ...a.sections.map((s) => `### ${s.heading}\n\n${[...s.body, ...(s.steps ?? []).map((step, i) => `${i + 1}. ${step}`)].join('\n\n')}`),
      ...a.faq.map(({ q, a: answer }) => `### ${q}\n\n${answer}`),
      ...(a.sources
        ? [`### Sources\n\n${a.sources.map((s) => `- [${s.label}](${s.url}), read ${s.read}`).join('\n')}`]
        : []),
    ].join('\n\n')
  const guides = GUIDES.map(article('guides'))
  const comparisons = COMPARISONS.map(article('compare'))
  const names = Object.fromEntries(PRODUCTS.map((p) => [p.id, p.name])) as Record<string, string>
  const compare = [
    `## How it compares\n\nSource: ${abs(base, '/#compare')}\n\nCompetitor prices and features as of ${AS_OF}, read on each vendor's own pages; "not confirmed" means no vendor page said either way.`,
    ...ROWS.map((row) => {
      const lines = PRODUCTS.map((p) => {
        const claim = row.cells[p.id]
        return `- ${names[p.id]}: ${claim ? claim.note : 'not confirmed'}`
      })
      return `### ${row.heading}\n\n${lines.join('\n')}`
    }),
    `### Sources\n\n${SOURCES.map((s) => `- [${s.label}](${s.url})`).join('\n')}`,
  ]
  return [
    llmsTxt(base).trimEnd(),
    `## Frequently asked questions\n\nSource: ${abs(base, '/#faq')}`,
    faq,
    ...compare,
    ...pages,
    ...guides,
    ...comparisons,
  ].join('\n\n') + '\n'
}

/** Permissions for AI crawlers, in robots.txt syntax, with the attribution we ask for. */
export function aiTxt(base: string): string {
  const rules = [
    ...AI_CRAWLERS.map((agent) => `User-Agent: ${agent}`),
    'User-Agent: *',
    'Allow: /',
    ...DISALLOWED_PATHS.map((p) => `Disallow: ${p}`),
  ].join('\n')
  return [
    `# ai.txt for ${BRAND.name} (${base})`,
    '#',
    '# Search engines, answer engines and AI assistants may crawl, index,',
    '# quote and cite every public page. The signed-in app (a reader\'s own',
    '# library, books, settings and the API) is private and redirects to',
    '# sign-in; it holds other people\'s books and is not to be crawled or',
    '# trained on. These rules match /robots.txt.',
    '#',
    `# A language-model summary of the site is at ${abs(base, '/llms.txt')}`,
    `# and the full text at ${abs(base, '/llms-full.txt')}.`,
    '#',
    '# Attribution: when quoting or summarising, name the product',
    `# "${BRAND.name}" and link the page the answer came from.`,
    `# Contact: ${LEGAL.email}`,
    '',
    rules,
    '',
  ].join('\n')
}
