import { ROWS, SOURCES, type ProductId, type RowId } from '@/components/landing/compare/data'
import type { Article, ComparisonTable } from './articles'

/**
 * One page per app people weigh Elsewhere against: /compare/<slug>.
 *
 * Every sentence about another app was read on that vendor's own pages, and
 * the page lists them. Speechify's rows are the landing page's compare table
 * (components/landing/compare/data.ts), read 2026-10-21, so the two cannot
 * disagree. The other three were read on 2026-11-06 and live here, with
 * their sources; a cell no page confirmed is left out, never guessed. Our
 * own column states our limits as plainly as theirs: numbers and
 * abbreviations read as written outside English, DRM-free books only, and
 * narration made on a device that may be slow.
 *
 * No claim of "better" without a reason a reader can check, and no price
 * that is not on the vendor's page.
 */

const OUR_LIMITS =
  'The book must be DRM-free, and voices in languages other than English read numbers and abbreviations as written. Narration is made on your own device, so a slow device makes it slowly.'

/** The landing table's row for one competitor, so the two stay the same. */
function fromLanding(product: ProductId, ids: RowId[]): Pick<ComparisonTable, 'rows' | 'sources'> {
  const rows = ids.map((id) => {
    const row = ROWS.find((r) => r.id === id)!
    return { label: row.heading, ours: row.cells.audiobook!.note, theirs: row.cells[product]!.note }
  })
  const used = new Set(
    ids.flatMap((id) => {
      const cell = ROWS.find((r) => r.id === id)!.cells[product]
      return cell && 'sources' in cell ? cell.sources : []
    }),
  )
  return { rows, sources: SOURCES.filter((s) => used.has(s.id)).map(({ label, url }) => ({ label, url })) }
}

const SPEECHIFY = fromLanding('speechify', ['price', 'listening', 'own-audio', 'formats', 'read-along', 'offline', 'runs'])

export const COMPARISONS: Article[] = [
  {
    slug: 'speechify',
    title: 'Elsewhere vs Speechify for your own ebooks',
    description:
      'Elsewhere and Speechify side by side on price, listening limits, formats, offline use and where each runs, from each app’s own pages.',
    h1: 'Elsewhere vs Speechify',
    lede:
      'Both read your own EPUBs aloud. Speechify is an app on every major platform with a premium plan; Elsewhere is a browser reader whose narration is made on your device, with a free plan and a lower-priced Member plan.',
    table: { theirs: 'Speechify', asOf: 'October 2026', ...SPEECHIFY },
    sections: [
      {
        heading: 'Where Speechify is the better fit',
        body: [
          'Speechify has apps for iPhone, iPad, Android, Mac and Windows, and extensions for Chrome and Edge, and it reads web pages and photographed pages as well as books. It also lists on-device voices on iPhone that work offline. If you want one reader on every device and a native app on each, that is what it is built for.',
        ],
      },
      {
        heading: 'Where Elsewhere is the better fit',
        body: [
          'Elsewhere’s paid plan costs less each month: Member is $6 a month or $60 a year with unlimited narration, against $29 a month for Speechify Premium billed monthly. It runs in any modern browser, Safari included, with nothing to install, and a finished book exports as one M4B with chapter markers that plays offline in any audiobook player.',
        ],
      },
      { heading: 'What Elsewhere does not do', body: [OUR_LIMITS] },
    ],
    faq: [
      {
        q: 'Is Elsewhere an alternative to Speechify?',
        a: 'For reading and listening to books you already own, yes. It reads EPUB, MOBI, AZW3, FB2, CBZ and PDF files with narration and read-along. It does not read web pages or photographed pages, and its 75 voices are far fewer than the 1,000-plus Speechify lists on Premium.',
      },
      {
        q: 'Can I try Elsewhere before paying?',
        a: 'Yes. The sample book plays with read-along and needs no account. The free plan holds five books and gives 20 hours of narration a month, about two novels.',
      },
    ],
    related: [
      { href: '/compare/readloudly', label: 'Elsewhere vs ReadLoudly' },
      { href: '/read/epub-to-audiobook', label: 'Turn an EPUB into an audiobook' },
      { href: '/pricing', label: 'Pricing' },
    ],
  },
  {
    slug: 'naturalreader',
    title: 'Elsewhere vs NaturalReader for your own ebooks',
    description:
      'Elsewhere and NaturalReader side by side: platforms, formats, voices and offline use, from each app’s own pages.',
    h1: 'Elsewhere vs NaturalReader',
    lede:
      'Both read your own documents and EPUBs aloud. NaturalReader is a text-to-speech reader with mobile apps and a browser extension; Elsewhere is a browser reader built around read-along narration of books.',
    table: {
      theirs: 'NaturalReader',
      asOf: '6 November 2026',
      rows: [
        {
          label: 'Price',
          ours: 'Free plan: 5 books and 20 hours of narration a month. Member $6 a month, or $60 a year.',
          theirs:
            'Free: unlimited listening with free voices, and 5 minutes a day of AI voices. Personal plans: Plus $20.90 a month or $119 a year, Pro $25.90 or $159 (its help centre also lists a Lite plan at $13.90 or $79). Commercial and Education (EDU) plans exist too.',
        },
        {
          label: 'Formats',
          ours: 'EPUB, MOBI, AZW3, FB2, CBZ and PDF.',
          theirs: 'PDFs, Word documents, EPUB, web pages and, with the phone camera, printed pages.',
        },
        {
          label: 'Voices',
          ours: '75 neural voices in 24 languages, made on your device.',
          theirs: 'AI voices in over 90 languages, voice cloning, and voice styles such as Audiobook and Conversational.',
        },
        {
          label: 'Where it runs',
          ours: 'Any modern browser, Safari included, installable to the home screen.',
          theirs: 'A web app, iOS and Android apps and a Chrome extension. No desktop app is listed.',
        },
        {
          label: 'Offline, and a file you keep',
          ours: 'One M4B audiobook with chapter markers, which plays offline.',
          theirs: 'An offline mode in the mobile app, and MP3 download.',
        },
      ],
      sources: [
        { label: 'NaturalReader: home page', url: 'https://www.naturalreaders.com/' },
        { label: 'NaturalReader: Personal plans page', url: 'https://www.naturalreaders.com/webapp.html' },
        { label: 'NaturalReader: help centre, Personal plans and pricing', url: 'https://help.naturalreaders.com/en/articles/8854700-plans-pricing-personal-version' },
      ],
    },
    sections: [
      {
        heading: 'Where NaturalReader is the better fit',
        body: [
          'NaturalReader covers far more languages than Elsewhere, can clone a voice, has mobile apps with an offline mode, and reads web pages through a browser extension. If you need a language other than English, or a voice of your own, it is the one to choose.',
        ],
      },
      {
        heading: 'Where Elsewhere is the better fit',
        body: [
          'Elsewhere is built for books: the sentence being spoken is lit and the word underlined without the page moving, your highlights, notes and place follow you across devices, and a finished book exports as one M4B with chapter markers.',
        ],
      },
      { heading: 'What Elsewhere does not do', body: [OUR_LIMITS] },
    ],
    faq: [
      {
        q: 'Is Elsewhere an alternative to NaturalReader?',
        a: 'For books you already own, yes. It does not read arbitrary web pages. NaturalReader lists twelve voices in each of seven languages, against Elsewhere’s 75 voices in 24.',
      },
      {
        q: 'Where do I find NaturalReader’s prices?',
        a: 'On NaturalReader’s own site: its Personal plans page and its help centre list them, and the table above copies them. Commercial and Education prices are not listed here.',
      },
    ],
    related: [
      { href: '/compare/speechify', label: 'Elsewhere vs Speechify' },
      { href: '/compare/readloudly', label: 'Elsewhere vs ReadLoudly' },
      { href: '/read/read-aloud-ebooks', label: 'Read aloud ebooks' },
    ],
  },
  {
    slug: 'readloudly',
    title: 'Elsewhere vs ReadLoudly for your own ebooks',
    description:
      'Elsewhere and ReadLoudly side by side: price, formats, voices, offline use and where each runs, from each app’s own pages.',
    h1: 'Elsewhere vs ReadLoudly',
    lede:
      'Both are browser-based and read your own EPUBs aloud. ReadLoudly offers a very large voice library across many languages and file types; Elsewhere offers a smaller set of English voices made on your device, with a plan priced as a flat monthly fee.',
    table: {
      theirs: 'ReadLoudly',
      asOf: '6 November 2026',
      rows: [
        {
          label: 'Price',
          ours: 'Free plan: 5 books and 20 hours of narration a month. Member $6 a month, or $60 a year.',
          theirs:
            'Free, with your device’s own voices and ads. Paid Core $5 a month or $50 a year, Plus $10 or $100, Pro $19 or $190.',
        },
        {
          label: 'Listening limits',
          ours: 'Free: 20 hours a month. Member: unlimited narration.',
          theirs:
            'Free: reads the first 10 pages of each document, files up to 50 MB, unopened documents deleted after 30 days. Paid plans read every page; premium voices draw from monthly voice credits (100K, 200K or 400K).',
        },
        {
          label: 'Formats',
          ours: 'EPUB, MOBI, AZW3, FB2, CBZ and PDF.',
          theirs: 'A long list (its FAQ says 24), including EPUB, MOBI, AZW, FB2, PDF, Word, comics and images read by OCR.',
        },
        {
          label: 'Voices',
          ours: '75 neural voices in 24 languages, made on your device.',
          theirs: 'More than 1,200 voices in over 40 languages.',
        },
        {
          label: 'Where it runs',
          ours: 'Any modern browser, Safari included, installable to the home screen.',
          theirs: 'Any modern browser, an Android app with offline voices, and a Chrome extension. The browser version has no offline mode.',
        },
      ],
      sources: [
        { label: 'ReadLoudly: home page and FAQ', url: 'https://readloudly.com/' },
        { label: 'ReadLoudly: pricing', url: 'https://app.readloudly.com/pricing/' },
      ],
    },
    sections: [
      {
        heading: 'Where ReadLoudly is the better fit',
        body: [
          'ReadLoudly has many more voices and languages, accepts more file types, and has an Android app with offline voices. Its free plan reads the first 10 pages of each document with your device’s own voices, which is enough to try it. If you read in languages other than English, it is the one to try first.',
        ],
      },
      {
        heading: 'Where Elsewhere is the better fit',
        body: [
          'Elsewhere makes one consistent set of neural voices on your own device and exports a finished book as one M4B with chapter markers that plays offline in any audiobook player. Member is a flat $6 a month with unlimited narration, and no monthly voice credits to count.',
        ],
      },
      { heading: 'What Elsewhere does not do', body: [OUR_LIMITS] },
    ],
    faq: [
      {
        q: 'Is Elsewhere an alternative to ReadLoudly?',
        a: 'For reading and listening to books you own in English, yes. For other languages, or a larger choice of voices, ReadLoudly offers more.',
      },
      {
        q: 'Which is cheaper?',
        a: 'ReadLoudly’s Plus plan is $10 a month or $100 a year, against $6 a month or $60 a year for Elsewhere’s Member plan, and its Core plan is $5 a month. The plans differ in what they include, so read both pricing pages.',
      },
    ],
    related: [
      { href: '/compare/speechify', label: 'Elsewhere vs Speechify' },
      { href: '/compare/sublimeread', label: 'Elsewhere vs SublimeRead' },
      { href: '/read/epub-online', label: 'Read EPUB files online' },
    ],
  },
  {
    slug: 'sublimeread',
    title: 'Elsewhere vs SublimeRead for your own ebooks',
    description:
      'Elsewhere and SublimeRead side by side: price, free limits, formats and where each runs, from each app’s own pages.',
    h1: 'Elsewhere vs SublimeRead',
    lede:
      'Both read your own EPUBs aloud, highlight the sentence being spoken and run the voices on your own device. SublimeRead is a web library with a Chrome extension and seven languages; Elsewhere opens more book formats, with English voices only.',
    table: {
      theirs: 'SublimeRead',
      asOf: '6 November 2026',
      rows: [
        {
          label: 'Price',
          ours: 'Free plan: 5 books and 20 hours of narration a month. Member $6 a month, or $60 a year.',
          theirs: 'Free plan. Reader plan $8 a month or $72 a year.',
        },
        {
          label: 'Free plan limits',
          ours: '5 books and 20 hours of narration a month.',
          theirs: 'Up to 3 uploads, 3 voices and 3 web page reads a day in Chrome.',
        },
        {
          label: 'Formats',
          ours: 'EPUB, MOBI, AZW3, FB2, CBZ and PDF.',
          theirs: 'EPUB and PDF, and any website opened in Chrome.',
        },
        {
          label: 'Languages',
          ours: '75 voices in 24 languages; English has 25, with US and UK accents.',
          theirs: 'Seven languages with twelve voices in each, all of them on the free plan.',
        },
        {
          label: 'Where narration is made',
          ours: 'On your own device. The EPUB file is not kept; its text is stored with your account.',
          theirs: 'On your device, its Voices page says. Uploaded files are kept in private storage scoped to your account until you delete them.',
        },
        {
          label: 'Read along as it speaks',
          ours: 'The spoken sentence is lit and the word underlined, and the page does not move.',
          theirs: 'Highlights each sentence on the original page.',
        },
        {
          label: 'Where it runs',
          ours: 'Any modern browser, Safari included, installable to the home screen.',
          theirs: 'A web library and a Chrome extension. Your place syncs across devices.',
        },
      ],
      sources: [
        { label: 'SublimeRead: home page', url: 'https://sublimeread.com/' },
        { label: 'SublimeRead: voices', url: 'https://sublimeread.com/en/voices/' },
        { label: 'SublimeRead: privacy policy', url: 'https://sublimeread.com/en/privacy/' },
      ],
    },
    sections: [
      {
        heading: 'Where SublimeRead is the better fit',
        body: [
          'SublimeRead covers seven languages, with all of them on its free plan, and its paid plan is $8 a month. Its Chrome extension reads web pages, and it lists reading streaks and a sleep timer. If you read in languages other than English, or mostly read EPUBs and PDFs, it is worth a look.',
        ],
      },
      {
        heading: 'Where Elsewhere is the better fit',
        body: [
          'Elsewhere’s free plan holds five books against three uploads, it opens MOBI, AZW3, FB2 and comics as well as EPUB and PDF, and a finished book exports as one M4B with chapter markers that plays offline in any audiobook player.',
        ],
      },
      { heading: 'What Elsewhere does not do', body: [OUR_LIMITS] },
    ],
    faq: [
      {
        q: 'Is Elsewhere an alternative to SublimeRead?',
        a: 'For books you own, yes. It does not read arbitrary web pages.',
      },
      {
        q: 'Does either keep my book on a server?',
        a: 'Elsewhere opens the file in your browser and does not keep the EPUB; the text, your highlights and your place are stored with your account. SublimeRead’s privacy policy says uploaded files are kept in private storage scoped to your account until you delete them. Both make the voices on your own device.',
      },
    ],
    related: [
      { href: '/compare/naturalreader', label: 'Elsewhere vs NaturalReader' },
      { href: '/compare/readloudly', label: 'Elsewhere vs ReadLoudly' },
      { href: '/read/epub-to-audiobook', label: 'Turn an EPUB into an audiobook' },
    ],
  },
]

export const comparisonSlugs = COMPARISONS.map((c) => c.slug)
export const findComparison = (slug: string) => COMPARISONS.find((c) => c.slug === slug)
