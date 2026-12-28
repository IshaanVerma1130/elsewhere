/**
 * Long-form public pages that are not a file format: guides (how to do one
 * thing) and comparisons (Elsewhere beside one other app). One table per
 * kind, one page component (components/site/ArticlePage.tsx), one route each.
 *
 * English only, like the changelog: the body is written once, and the page
 * marks itself `lang="en"` for a reader whose interface is another language.
 * (Translations serve readers only, not search; see i18n/config.ts.)
 *
 * The rule of lib/landing/format-pages.ts holds here: a sentence about this
 * product is one the landing FAQ, PRODUCT.md or the code already makes, and
 * a limit changed there changes here. No testimonial, count or ranking, and
 * no "free forever" (there is a free plan and a paid Member plan).
 */

export interface ArticleSection {
  heading: string
  body: string[]
  /** An ordered list of steps, after the body. */
  steps?: string[]
}

/** Elsewhere beside one other app, row by row, every competitor cell sourced. */
export interface ComparisonTable {
  /** The other app's name, the second column's heading. */
  theirs: string
  /** When the other app's pages were read, said above the table. */
  asOf: string
  rows: { label: string; ours: string; theirs: string }[]
  sources: { label: string; url: string }[]
}

export interface Article {
  slug: string
  /** Metadata title; the layout appends the site name. */
  title: string
  /** Metadata description, under ~160 characters. */
  description: string
  h1: string
  lede: string
  table?: ComparisonTable
  sections: ArticleSection[]
  faq: { q: string; a: string }[]
  /**
   * Pages about other organisations that the body leans on, each with the day
   * it was read. A sentence about another organisation that none of these
   * confirms does not belong in the body. (A comparison keeps its sources in
   * `table`.)
   */
  sources?: { label: string; url: string; read: string }[]
  /** Paths of related pages, shown after the FAQ. */
  related: { href: string; label: string }[]
}

export const GUIDES: Article[] = [
  {
    slug: 'convert-epub-to-audiobook',
    title: 'Convert an EPUB to an audiobook in your browser',
    description:
      'Turn a DRM-free EPUB into an audiobook with narration made on your own device, then listen as it is made or export one M4B. What is and is not uploaded.',
    h1: 'Convert an EPUB to an audiobook in your browser',
    lede:
      'You need a DRM-free EPUB and a recent browser. The narration is made on your own device, not on our servers, and you can start listening before the whole book is finished.',
    sections: [
      {
        heading: 'The steps',
        body: [],
        steps: [
          'Sign in with Google and add your EPUB to the library. MOBI, AZW3 and FB2 files work too.',
          'Open the book and choose Make an audiobook in the Audio Studio.',
          'Pick one of the 75 voices; the picker offers the ones for your book’s language. The first time, your browser downloads that voice, usually about 63 MB, and keeps it.',
          'Start. Narration begins at the first passage, so you can listen to everything made so far while the rest is still working.',
          'When the book is finished, listen in the app, or export it as one M4B with chapter markers.',
        ],
      },
      {
        heading: 'What is and is not uploaded',
        body: [
          'Your book is opened in your browser and the EPUB file itself is not kept. Its text, your highlights and notes, and your place are stored with your account, which is how they are on every device you sign in on. The narration itself is made on your own device: our servers store and serve files, and never synthesize speech.',
          'Audio is kept in one place per book: on our server (the default when it fits, up to 1 GB of audio per account on the free plan) or on one named browser and device. We run no advertising or analytics trackers and do not use your books to train any model.',
        ],
      },
      {
        heading: 'What you need',
        body: [
          'Making narration needs a recent browser, Safari included. Listening to narration that is already made works in any modern browser. The book must be DRM-free: books bought in the Kindle store are locked with Amazon DRM and will not open. If a store sells a DRM-free download of the same book, that file will work.',
          'How long a book takes depends on your device, the voice and the length of the book. Once a few passages are done, the Audio Studio estimates the time left from that run’s own pace.',
        ],
      },
      {
        heading: 'What it costs',
        body: [
          'There is a free plan: up to five books and 20 hours of narration a month, about two novels. Member is $6 a month or $60 a year, with unlimited narration. The voice runs on your device, so narration has no per-character voice cost on our side.',
        ],
      },
    ],
    faq: [
      {
        q: 'Do I need to install anything?',
        a: 'No. It runs in the browser on a phone, tablet or computer, and it can be added to the home screen. The only download is the voice you choose, once.',
      },
      {
        q: 'Can I try it without an account?',
        a: 'Yes. The sample book plays with read-along and needs no account and no upload.',
      },
      {
        q: 'Are there voices in other languages?',
        a: 'Yes: 75 voices in 24 languages, 25 of them English with US and UK accents. The app recognises your book’s language and offers the voices for it. The interface itself is available in English, French, German, Spanish and Simplified Chinese.',
      },
    ],
    related: [
      { href: '/guides/make-m4b-from-epub', label: 'Make an M4B from an EPUB' },
      { href: '/read/epub-to-audiobook', label: 'Turn an EPUB into an audiobook' },
      { href: '/try', label: 'Try the read-along sample' },
    ],
  },
  {
    slug: 'make-m4b-from-epub',
    title: 'Make an M4B audiobook from an EPUB',
    description:
      'Export a narrated EPUB as one M4B file with chapter markers that plays in audiobook players and VLC, including offline. The steps, and the limits worth knowing.',
    h1: 'Make an M4B audiobook from an EPUB',
    lede:
      'An M4B is the single-file audiobook format with chapters. Narrate a book here, export it, and it plays in any audiobook player and in VLC, with no connection needed.',
    sections: [
      {
        heading: 'The steps',
        body: [],
        steps: [
          'Add your DRM-free EPUB and make its audio in the Audio Studio (the guide to converting an EPUB to an audiobook has the details).',
          'When the audio is made, open the export section and choose M4B audiobook: one file, with chapter markers.',
          'Choose Export M4B. The page prepares the file and shows its progress, then offers Download M4B.',
          'Open the file in an audiobook player, or in VLC. It plays offline.',
        ],
      },
      {
        heading: 'What is in the file',
        body: [
          'The narration is MP3 audio inside an M4B container. Nothing is decoded or re-encoded on the way, so the book’s length is exactly the length of the narration. The chapter list is read by players that understand MP4 chapters, which is why this works in VLC where chapters stored in an MP3 do not.',
        ],
      },
      {
        heading: 'Limits worth knowing',
        body: [
          'A book keeps its first 255 chapters in the chapter list; the audio itself is whole. If only part of a book has audio on the device you export from, the M4B holds just that part, and the page says so before you export.',
          'The audio is made from the text of the book, so a DRM-locked book cannot be exported: only DRM-free files open. Audio kept on one browser plays only there, which is why exporting is also the way to move or back up a book you narrated.',
        ],
      },
    ],
    faq: [
      {
        q: 'Which players open an M4B?',
        a: 'Audiobook players and VLC, on a phone or a computer. On phones and in cars that show media information, the lock screen and the dashboard show the book and chapter, and their play, skip and chapter buttons work.',
      },
      {
        q: 'Can I get plain MP3 files instead?',
        a: 'The export is one M4B file. Its audio is MP3, carried in an M4B container so that the chapter markers travel with it.',
      },
    ],
    related: [
      { href: '/guides/convert-epub-to-audiobook', label: 'Convert an EPUB to an audiobook in your browser' },
      { href: '/read/epub-to-audiobook', label: 'Turn an EPUB into an audiobook' },
      { href: '/pricing', label: 'Pricing' },
    ],
  },
  {
    slug: 'where-to-find-drm-free-ebooks',
    title: 'Where to find DRM-free ebooks',
    description:
      'Why a Kindle-store book will not open in Elsewhere, and where DRM-free ebooks come from: Project Gutenberg, Standard Ebooks and sellers that skip DRM.',
    h1: 'Where to find DRM-free ebooks',
    lede:
      'Elsewhere opens only DRM-free ebooks, so a book bought in the Kindle store will usually not open. This guide says what that means and where DRM-free books come from.',
    sections: [
      {
        heading: 'What DRM is',
        body: [
          'DRM, short for digital rights management, is a lock a seller puts on an ebook file. A locked file opens only in the seller’s own apps and devices. Amazon’s help for authors says that applying DRM limits a book to Kindle apps and devices. A DRM-free file has no lock, so any reader that supports its format can open it.',
        ],
      },
      {
        heading: 'Why a Kindle-store book will not open here',
        body: [
          'Elsewhere reads the file you add. A file with DRM is locked, so Elsewhere cannot read the book inside it. It opens only DRM-free files, in any format it supports. A book in the Kindle store carries DRM unless its author chose otherwise. The lock is Amazon’s, not a fault in your copy, and the book still opens in Kindle apps and on Kindle devices.',
          'Amazon now lets authors publish without DRM. It says that since 20 January 2026, verified purchasers can download an EPUB or PDF of a book whose author confirmed it is DRM-free. Not every book has one: a title published before 9 December 2025 without DRM is not offered that way unless its author confirms the choice. If Amazon offers an EPUB or PDF of a book you bought, that file works here.',
        ],
      },
      {
        heading: 'Where DRM-free ebooks come from',
        body: [
          'Project Gutenberg publishes books that are in the public domain in the United States. It says there are never logins or fees from Project Gutenberg, and that nothing in Project Gutenberg has DRM. The Store lists its books, so you can add one without downloading a file first.',
          'Standard Ebooks is a volunteer project that makes carefully formatted editions of books believed to be in the US public domain. It says its ebooks are distributed free of cost, and it dedicates its own work to the public domain. Download the compatible epub, the edition it prepares for ereaders other than Kindles.',
          'Some sellers sell only DRM-free files. Baen Ebooks says it sells only DRM-free ebooks, and that a purchase gives you every format it offers, including EPUB. Pragmatic Bookshelf lists DRM-free ebooks among the ways it is different. Before you buy anywhere else, look for the seller’s own statement about DRM.',
        ],
      },
      {
        heading: 'If a book will not open',
        body: [],
        steps: [
          'Check where the file came from. A Kindle-store book is locked unless Amazon offers an EPUB or PDF download for that title.',
          'Search the Store for the title. If it is in the public domain, Project Gutenberg may have it.',
          'Look for an edition from a seller that says it sells without DRM, and buy it there.',
          'Add the DRM-free file to your library and open it.',
        ],
      },
    ],
    faq: [
      {
        q: 'Why will my Kindle book not open in Elsewhere?',
        a: 'It is locked with DRM, which limits a Kindle-store book to Kindle apps and devices. Elsewhere opens only DRM-free files.',
      },
      {
        q: 'Does a Kindle-store book ever open here?',
        a: 'Yes, if you have a DRM-free file of it. Amazon says that since 20 January 2026, verified purchasers can download an EPUB or PDF of books whose authors chose no DRM. Not every title has one.',
      },
      {
        q: 'Are Project Gutenberg books free?',
        a: 'Project Gutenberg says there are never logins or fees from it. Its books are in the public domain in the United States, which makes them mostly older books.',
      },
      {
        q: 'Does Elsewhere sell books?',
        a: 'No. The Store lists free books from Project Gutenberg, and any other book is a file you add yourself.',
      },
    ],
    sources: [
      { label: 'Project Gutenberg: Mobile devices and Kindle', url: 'https://www.gutenberg.org/help/mobile.html', read: '9 November 2026' },
      { label: 'Project Gutenberg: FAQ', url: 'https://www.gutenberg.org/help/faq.html', read: '9 November 2026' },
      { label: 'Standard Ebooks: About', url: 'https://standardebooks.org/about', read: '9 November 2026' },
      { label: 'Standard Ebooks: How to use our ebooks', url: 'https://standardebooks.org/help/how-to-use-our-ebooks', read: '9 November 2026' },
      { label: 'Baen Books: DRM', url: 'https://www.baen.com/t-drm', read: '9 November 2026' },
      { label: 'Pragmatic Bookshelf', url: 'https://pragprog.com/', read: '9 November 2026' },
      { label: 'Amazon KDP: Digital Rights Management', url: 'https://kdp.amazon.com/en_US/help/topic/GDDXGH9VR22ACM8U', read: '9 November 2026' },
    ],
    related: [
      { href: '/store', label: 'Browse the Store' },
      { href: '/read/epub-to-audiobook', label: 'Turn an EPUB into an audiobook' },
      { href: '/try', label: 'Try the read-along sample' },
    ],
  },
]

export const guideSlugs = GUIDES.map((g) => g.slug)
export const findGuide = (slug: string) => GUIDES.find((g) => g.slug === slug)
