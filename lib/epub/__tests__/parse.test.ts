import { describe, it, expect } from 'vitest'
import { parseEpub, EpubParseError } from '../parse'
import { buildEpub3, chapterHtml } from './fixtures'

const CH1 =
  'This is the first chapter of a tale that begins on a quiet morning, long before anyone suspected what would come to pass in the weeks ahead.'
const CH2 =
  'The second chapter continues the story, describing the journey through the forest and the strange lights that flickered between the trees.'

const PART_ONE =
  'Long before the town had a name, settlers gathered here each autumn to trade goods brought down from the mountains along the old stone road.'
const PART_TWO =
  'Years later their descendants still returned each season, though the road had crumbled and the mountains had grown wilder and less kind.'

const COVER =
  'This edition was prepared with care by a small press devoted to preserving forgotten stories from the region for a new generation of readers.'
const FRONT_CH1 =
  'The first real chapter opens with a storm rolling in from the coast, rattling the shutters of every house along the harbor road that night.'

const FIRST_PART =
  'First part of the story unfolds slowly, describing the old house at the edge of town and the family who has lived there for three generations.'
const SECOND_PART =
  'Second part of the story shifts forward in time, following the youngest daughter as she leaves home to study in the distant capital city.'

const ONE =
  'Chapter one follows the narrator through a long and winding day spent wandering the docks in search of a ship bound for somewhere warmer.'
const TWO =
  'Chapter two picks up the following morning, as the narrator finally boards a creaking vessel bound south along the rocky coastline.'

describe('parseEpub', () => {
  it('extracts metadata and chapters', async () => {
    const epub = await buildEpub3({
      title: 'A Tale',
      author: 'Ada Lovelace',
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml([CH1]) },
        { href: 'ch2.xhtml', html: chapterHtml([CH2]) },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Two', target: 'ch2.xhtml' },
      ],
    })

    const book = await parseEpub(epub)
    expect(book.title).toBe('A Tale')
    expect(book.author).toBe('Ada Lovelace')
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(book.chapters[0].text).toBe(CH1)
    expect(book.chapters.map((c) => c.index)).toEqual([0, 1])
  })

  it('keeps a formula on its own words when cleanup shortens the text around it', async () => {
    // Regression: cleanup deletes citation-like "[ 1 ]", which a matrix's
    // words often are. Marks were re-mapped through it and formulas were
    // not, so their ranges ran past their block and the server refused
    // the whole chapter.
    const html = chapterHtml([CH1, CH2, CH1, CH2, 'See [1] then <math><mfenced open="[" close="]"><mn>1</mn></mfenced></math> done.'])
    const epub = await buildEpub3({ chapters: [{ href: 'ch1.xhtml', html }], nav: [{ title: 'One', target: 'ch1.xhtml' }] })
    const [chapter] = (await parseEpub(epub)).chapters
    const block = chapter.blocks!.find((b) => b.maths)!
    const [formula] = block.maths!
    expect(chapter.text.slice(block.start + formula.start, block.start + formula.end)).toBe('1')
  })

  it('opens an endnote from the back of the book at its reference, and never narrates the marker', async () => {
    // The calibre convention: an untyped superscript link into a notes file,
    // whose note links back. The back-link is a marker link too, and must
    // not be read as a reference into the chapter. "[2]" is deleted by
    // cleanup, so the note's point must be remapped through it.
    const ch1 = chapterHtml([`${CH1} See [2] the shore.<sup><a id="r1" href="notes.xhtml#n1">1</a></sup> Then home.`])
    const notes = chapterHtml([CH2, '<sup><a href="ch1.xhtml#r1">1</a></sup> The old harbour, rebuilt in 1890.'], ['', 'n1'])
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: ch1 },
        { href: 'notes.xhtml', html: notes },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Notes', target: 'notes.xhtml' },
      ],
    })
    const [chapter, back] = (await parseEpub(epub)).chapters
    expect(chapter.text).toContain('the shore. Then home.')
    const block = chapter.blocks!.find((b) => b.notes)!
    const [note] = block.notes!
    expect(note).toMatchObject({ label: '1', text: 'The old harbour, rebuilt in 1890.' })
    expect(chapter.text.slice(block.start, block.start + note.at)).toMatch(/the shore\.$/)
    expect(back.blocks!.some((b) => b.notes)).toBe(false)
  })

  it('numbers notes the book marks with a symbol, since a reader looks for a number', async () => {
    const ref = (id: string) => `<a epub:type="noteref" href="#${id}">*</a>`
    const html = chapterHtml([CH2, `${CH1} First${ref('a')} and second${ref('b')} claims.`]).replace(
      '</body>',
      '<aside epub:type="footnote" id="a">One source.</aside><aside epub:type="footnote" id="b">Another.</aside></body>',
    )
    const epub = await buildEpub3({ chapters: [{ href: 'ch1.xhtml', html }], nav: [{ title: 'One', target: 'ch1.xhtml' }] })
    const [chapter] = (await parseEpub(epub)).chapters
    expect(chapter.blocks!.flatMap((b) => b.notes ?? []).map((n) => n.label)).toEqual(['1', '2'])
  })

  it('leads a link to the place in the book it names, wherever cleanup moved it', async () => {
    // Cleanup deletes "[2]" before the target, so the target's offset has to
    // travel through the same map the text did. calibre sets a chapter's
    // target on <body>; a script link is never kept.
    const ch1 = chapterHtml([
      `${CH1} See <a href="ch2.xhtml#far">the far shore</a>, <a href="ch2.xhtml#top">chapter two</a>, ` +
        '<a href="https://example.com/">the site</a> and <a href="javascript:alert(1)">this</a>.',
    ])
    const ch2 = chapterHtml([CH2, 'Cited [2] then <span id="far">the far shore itself</span>.']).replace('<body>', '<body id="top">')
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: ch1 },
        { href: 'ch2.xhtml', html: ch2 },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Two', target: 'ch2.xhtml' },
      ],
    })
    const [one, two] = (await parseEpub(epub)).chapters
    const block = one.blocks!.find((b) => b.links)!
    const [far, start, web, ...rest] = block.links!
    expect(far.chapter).toBe(two.index)
    expect(two.text.slice(far.at!)).toMatch(/^the far shore itself/)
    expect(start).toMatchObject({ chapter: two.index, at: 0 })
    expect(web.href).toBe('https://example.com/')
    expect(rest).toEqual([])
  })

  it('appends a spine document with no nav entry to the previous chapter', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml([PART_ONE]) },
        { href: 'ch1b.xhtml', html: chapterHtml([PART_TWO]) },
      ],
      nav: [{ title: 'One', target: 'ch1.xhtml' }],
    })

    const book = await parseEpub(epub)
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0].text).toBe(`${PART_ONE}\n\n${PART_TWO}`)
  })

  it('puts documents before the first nav entry into front matter', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'cover.xhtml', html: chapterHtml([COVER]) },
        { href: 'ch1.xhtml', html: chapterHtml([FRONT_CH1]) },
      ],
      nav: [{ title: 'One', target: 'ch1.xhtml' }],
    })

    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['Front Matter', 'One'])
  })

  it('splits one document at fragment targets', async () => {
    const epub = await buildEpub3({
      chapters: [
        {
          href: 'all.xhtml',
          html: chapterHtml([FIRST_PART, SECOND_PART], ['start', 'mid']),
        },
      ],
      nav: [
        { title: 'One', target: 'all.xhtml#start' },
        { title: 'Two', target: 'all.xhtml#mid' },
      ],
    })

    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(book.chapters[0].text).toBe(FIRST_PART)
    expect(book.chapters[1].text).toBe(SECOND_PART)
  })

  it('reports progress per spine document', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml([ONE]) },
        { href: 'ch2.xhtml', html: chapterHtml([TWO]) },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Two', target: 'ch2.xhtml' },
      ],
    })

    const seen: number[] = []
    await parseEpub(epub, (done, total) => {
      expect(total).toBe(2)
      seen.push(done)
    })
    expect(seen).toEqual([1, 2])
  })

  it('rejects an image-only EPUB', async () => {
    const epub = await buildEpub3({
      chapters: [{ href: 'p1.xhtml', html: '<html><body><img src="p1.png"/></body></html>' }],
      nav: [{ title: 'Page 1', target: 'p1.xhtml' }],
    })

    await expect(parseEpub(epub)).rejects.toThrow(EpubParseError)
    await expect(parseEpub(epub)).rejects.toThrow(/no readable text/i)
  })

  it('rejects a book whose pages carry only scraps of text under the guard threshold', async () => {
    // A scanned comic or manga where each page is image-only apart from a
    // stray page number or watermark: individually non-empty, but nowhere
    // near enough real text to narrate. This is the case a strict
    // zero-character check would miss.
    const epub = await buildEpub3({
      chapters: [
        { href: 'p1.xhtml', html: chapterHtml(['12']) },
        { href: 'p2.xhtml', html: chapterHtml(['13']) },
        { href: 'p3.xhtml', html: chapterHtml(['END']) },
        { href: 'p4.xhtml', html: chapterHtml(['(c) scanlations']) },
      ],
      nav: [
        { title: 'Page 1', target: 'p1.xhtml' },
        { title: 'Page 2', target: 'p2.xhtml' },
        { title: 'Page 3', target: 'p3.xhtml' },
        { title: 'Page 4', target: 'p4.xhtml' },
      ],
    })

    await expect(parseEpub(epub)).rejects.toThrow(EpubParseError)
    await expect(parseEpub(epub)).rejects.toThrow(/no readable text/i)
  })

  it('rejects a non-EPUB file', async () => {
    await expect(parseEpub(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      EpubParseError,
    )
  })
})

describe('front matter', () => {
  const prose = (word: string) => Array.from({ length: 6 }, () => `${word} `.repeat(20).trim())
  const MARK = { front: '<', body: '+', back: '>' } as const
  const titles = (b: Awaited<ReturnType<typeof parseEpub>>) =>
    b.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)

  it('marks the leading documents the contents list never names', async () => {
    // How it looks in a real book: cover, title page and copyright are
    // spine documents with no nav entry, so they land in one unnamed lump
    // ahead of everything the contents list knows about.
    const epub = await buildEpub3({
      chapters: [
        { href: 'cover.xhtml', html: chapterHtml(prose('cover')) },
        { href: 'pref.xhtml', html: chapterHtml(prose('preface')) },
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
      ],
      nav: [
        { title: 'PREFACE', target: 'pref.xhtml' },
        { title: '1. Beginning', target: 'c1.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual([
      '< Front Matter',
      '+ PREFACE',
      '+ 1. Beginning',
    ])
  })

  it('marks apparatus the contents list does name', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'toc.xhtml', html: chapterHtml(prose('contents')) },
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
      ],
      nav: [
        { title: 'Contents', target: 'toc.xhtml' },
        { title: '1. Beginning', target: 'c1.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual(['< Contents', '+ 1. Beginning'])
  })

  it('marks a document the spine excludes from the reading order', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'ad.xhtml', html: chapterHtml(prose('advert')), linear: false },
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
      ],
      nav: [
        { title: 'Advertisement', target: 'ad.xhtml' },
        { title: '1. Beginning', target: 'c1.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual(['< Advertisement', '+ 1. Beginning'])
  })

  it('never begins the book after a preface', async () => {
    // A preface is front matter to a typesetter and page one to a reader.
    const epub = await buildEpub3({
      chapters: [
        { href: 'fw.xhtml', html: chapterHtml(prose('foreword')) },
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
      ],
      nav: [
        { title: 'Foreword', target: 'fw.xhtml' },
        { title: '1. Beginning', target: 'c1.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual(['+ Foreword', '+ 1. Beginning'])
  })

  it('leaves apparatus alone in the middle of a book', async () => {
    // The property that matters most: apparatus is a run at each END. A
    // contents list sitting between two chapters is part of the book and
    // must not disappear out of the middle of someone's reading, however
    // exactly its title matches. The same title at the back is apparatus,
    // which is the whole reason position decides this and not the name.
    const epub = await buildEpub3({
      chapters: [
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        { href: 'toc.xhtml', html: chapterHtml(prose('contents')) },
        { href: 'c2.xhtml', html: chapterHtml(prose('two')) },
        { href: 'cr.xhtml', html: chapterHtml(prose('copyright')) },
      ],
      nav: [
        { title: '1. Beginning', target: 'c1.xhtml' },
        { title: 'Contents', target: 'toc.xhtml' },
        { title: '2. Middle', target: 'c2.xhtml' },
        { title: 'Copyright', target: 'cr.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual([
      '+ 1. Beginning',
      '+ Contents',
      '+ 2. Middle',
      '> Copyright',
    ])
  })

  it('shows the whole book rather than none of it', async () => {
    // Every chapter looks like apparatus. Showing a reader a copyright page
    // is a far smaller failure than showing them an empty book.
    const epub = await buildEpub3({
      chapters: [
        { href: 'cover.xhtml', html: chapterHtml(prose('cover')) },
        { href: 'cr.xhtml', html: chapterHtml(prose('copyright')) },
      ],
      nav: [
        { title: 'Cover', target: 'cover.xhtml' },
        { title: 'Copyright', target: 'cr.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual(['+ Cover', '+ Copyright'])
  })
})

describe('headings recovered from the book\'s stylesheet', () => {
  const body = (w: string) => `${w} `.repeat(30).trim()

  it('finds them, and makes the chapter opening outrank its sections', async () => {
    // The book this was built against sets its chapter title and its
    // section heads at the SAME size, so the ladder alone renders a chapter
    // opening no larger than the first section inside it. Position supplies
    // what the stylesheet does not.
    const epub = await buildEpub3({
      // The real ladder: a part-opener size above the one the chapter
      // title and its section heads SHARE, which is what makes the
      // position rule necessary rather than decorative.
      css: `.huge { font-size: 1.83333em }
            .big { font-size: 1.29167em }
            .mid { font-size: 1.2em }
            .tiny { font-size: 0.75em }`,
      chapters: [
        {
          href: 'c1.xhtml',
          html: `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
<p class="x"><span class="big">1. Charting</span></p>
<p>${body('chartists')}</p>
<p class="x"><span class="big">How I Began to Trade</span></p>
<p>${body('trading')}</p>
<p>A footnote marker <span class="tiny">12</span> sits here.</p>
</body></html>`,
        },
      ],
      nav: [{ title: '1. Charting', target: 'c1.xhtml' }],
    })

    const book = await parseEpub(epub)
    const chapter = book.chapters[0]
    const seen = chapter.blocks
      .filter((b) => b.kind !== 'p')
      .map((b) => `${b.kind}: ${chapter.text.slice(b.start, b.end)}`)

    expect(seen).toEqual(['h1: 1. Charting', 'h2: How I Began to Trade'])
    // The small class is not a heading, and the line holding it is prose.
    expect(chapter.text).toContain('A footnote marker 12 sits here.')
  })
})

describe('back matter', () => {
  const prose = (w: string) => Array.from({ length: 6 }, () => `${w} `.repeat(20).trim())
  const MARK = { front: '<', body: '+', back: '>' } as const

  it('marks the run a book closes with', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        { href: 'src.xhtml', html: chapterHtml(prose('sources')) },
        { href: 'ack.xhtml', html: chapterHtml(prose('thanks')) },
        { href: 'auth.xhtml', html: chapterHtml(prose('author')) },
        { href: 'idx.xhtml', html: chapterHtml(prose('index')) },
        { href: 'eula.xhtml', html: chapterHtml(prose('licence')) },
      ],
      nav: [
        { title: '1. Beginning', target: 'c1.xhtml' },
        { title: 'Sources', target: 'src.xhtml' },
        { title: 'Acknowledgments', target: 'ack.xhtml' },
        { title: 'About the Author', target: 'auth.xhtml' },
        { title: 'INDEX', target: 'idx.xhtml' },
        { title: 'End User License Agreement', target: 'eula.xhtml' },
      ],
    })
    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)).toEqual([
      '+ 1. Beginning',
      '> Sources',
      '> Acknowledgments',
      '> About the Author',
      '> INDEX',
      '> End User License Agreement',
    ])
  })

  it("skips Project Gutenberg's closing licence (Moby Dick, pg2701)", async () => {
    // Gutenberg EPUBs end with "THE FULL PROJECT GUTENBERG\u2122 LICENSE", a
    // title no list named, so the licence was narrated as the last chapter.
    const epub = await buildEpub3({
      chapters: [
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        { href: 'c2.xhtml', html: chapterHtml(prose('two')) },
        { href: 'lic.xhtml', html: chapterHtml(prose('licence')) },
      ],
      nav: [
        { title: 'Chapter 1', target: 'c1.xhtml' },
        { title: 'Epilogue', target: 'c2.xhtml' },
        { title: 'THE FULL PROJECT GUTENBERG\u2122 LICENSE', target: 'lic.xhtml' },
      ],
    })
    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)).toEqual([
      '+ Chapter 1',
      '+ Epilogue',
      '> THE FULL PROJECT GUTENBERG\u2122 LICENSE',
    ])
  })

  it('does not treat an appendix as apparatus', async () => {
    // An appendix is as often a chapter as it is apparatus, and refusing
    // to narrate one would be the worse mistake of the two.
    const epub = await buildEpub3({
      chapters: [
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        { href: 'app.xhtml', html: chapterHtml(prose('appendix')) },
        { href: 'idx.xhtml', html: chapterHtml(prose('index')) },
      ],
      nav: [
        { title: '1. Beginning', target: 'c1.xhtml' },
        { title: 'Appendix A', target: 'app.xhtml' },
        { title: 'Index', target: 'idx.xhtml' },
      ],
    })
    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)).toEqual([
      '+ 1. Beginning',
      '+ Appendix A',
      '> Index',
    ])
  })

  it('finds both ends of the same book', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'cov.xhtml', html: chapterHtml(prose('cover')) },
        { href: 'pref.xhtml', html: chapterHtml(prose('preface')) },
        { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        { href: 'idx.xhtml', html: chapterHtml(prose('index')) },
      ],
      nav: [
        { title: 'PREFACE', target: 'pref.xhtml' },
        { title: '1. Beginning', target: 'c1.xhtml' },
        { title: 'Index', target: 'idx.xhtml' },
      ],
    })
    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)).toEqual([
      '< Front Matter',
      '+ PREFACE',
      '+ 1. Beginning',
      '> Index',
    ])
  })
})

describe('a copyright page the contents list does not name as one', () => {
  const prose = (w: string) => Array.from({ length: 6 }, () => `${w} `.repeat(20).trim())
  const MARK = { front: '<', body: '+', back: '>' } as const
  const titles = (b: Awaited<ReturnType<typeof parseEpub>>) =>
    b.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)

  // Taken from the real book this was found in. The contents list names the
  // copyright page after the BOOK, so every title rule missed it - and
  // because the front run stops at the first miss, the "Table of Contents"
  // immediately behind it was unreachable too. The book opened on its own
  // disclaimer.
  const copyrightPage = [
    'How to Day Trade for a Living A Beginner\u2019s Guide to Tools and Tactics',
    '\u00a9 Andrew Aziz, Ph.D.',
    '\u00a9 Founder and CEO, Peak Capital Trading',
    'DISCLAIMER:',
    'The author and the Company is NOT an investment advisory service. '.repeat(6),
  ]

  const book = async (navTitleForPageOne: string) =>
    parseEpub(
      await buildEpub3({
        title: 'How to Day Trade for a Living: Tools, Tactics, Money Management',
        chapters: [
          { href: 'p1.xhtml', html: chapterHtml(copyrightPage) },
          { href: 'toc.xhtml', html: chapterHtml(prose('contents')) },
          { href: 'fw.xhtml', html: chapterHtml(prose('foreword')) },
          { href: 'c1.xhtml', html: chapterHtml(prose('one')) },
        ],
        nav: [
          { title: navTitleForPageOne, target: 'p1.xhtml' },
          { title: 'Table of Contents', target: 'toc.xhtml' },
          { title: 'Foreword', target: 'fw.xhtml' },
          { title: 'Chapter 1: Introduction', target: 'c1.xhtml' },
        ],
      }),
    )

  it('recognises it by the notice it carries', async () => {
    // Named something the title rules have never heard of.
    expect(titles(await book('Praise and Legal'))).toEqual([
      '< Praise and Legal',
      '< Table of Contents',
      '+ Foreword',
      '+ Chapter 1: Introduction',
    ])
  })

  it('recognises a page named after the book itself', async () => {
    // The real case: the nav carries the title without its subtitle.
    expect(titles(await book('How to Day Trade for a Living'))).toEqual([
      '< How to Day Trade for a Living',
      '< Table of Contents',
      '+ Foreword',
      '+ Chapter 1: Introduction',
    ])
  })

  it('does not take a whole chapter for a copyright page', async () => {
    // A chapter long enough to be a chapter is a chapter, whatever symbols
    // it happens to contain - a book about publishing will discuss \u00a9.
    const epub = await buildEpub3({
      title: 'A Book About Publishing Rights',
      chapters: [
        {
          href: 'c1.xhtml',
          html: chapterHtml([
            'Chapter One',
            `The \u00a9 symbol has a long history. ${'This is the body of a real chapter. '.repeat(400)}`,
          ]),
        },
        { href: 'c2.xhtml', html: chapterHtml(prose('two')) },
      ],
      nav: [
        { title: '1. The Symbol', target: 'c1.xhtml' },
        { title: '2. After It', target: 'c2.xhtml' },
      ],
    })
    expect(titles(await parseEpub(epub))).toEqual(['+ 1. The Symbol', '+ 2. After It'])
  })
})

describe('apparatus, as ten real books actually title it', () => {
  const prose = (w: string) => Array.from({ length: 6 }, () => `${w} `.repeat(20).trim())
  const long = (w: string) => Array.from({ length: 6 }, () => `${w} `.repeat(300).trim())
  const MARK = { front: '<', body: '+', back: '>' } as const
  const mark = (b: Awaited<ReturnType<typeof parseEpub>>) =>
    b.chapters.map((c) => `${MARK[c.matter]} ${c.title}`)

  const make = (entries: [title: string, body: string[]][]) =>
    buildEpub3({
      chapters: entries.map(([, html], i) => ({ href: `f${i}.xhtml`, html: chapterHtml(html) })),
      nav: entries.map(([title], i) => ({ title, target: `f${i}.xhtml` })),
    })

  it('sees through the decoration publishers add to a title', async () => {
    // Every one of these shipped in a real book and every one missed,
    // because the patterns were matched against the raw string: "Copyright
    // Page", "Copyright Notice", "Half Title page", "Dedication Page".
    const book = await parseEpub(
      await make([
        ['Half Title page', prose('half')],
        ['Copyright Page', prose('copy')],
        ['Copyright Notice', prose('notice')],
        ['Dedication Page', prose('ded')],
        ['Preface', long('preface')],
        ['1. Beginning', long('one')],
      ]),
    )
    expect(mark(book)).toEqual([
      '< Half Title page',
      '< Copyright Page',
      '< Copyright Notice',
      '< Dedication Page',
      '+ Preface',
      '+ 1. Beginning',
    ])
  })

  it('reads a run of front matter it has to get through in one go', async () => {
    // One book opens with seven apparatus pages. Missing the first -
    // "About This eBook", a Pearson accessibility page - left all seven in
    // the running text, because the run stops at the first miss.
    const book = await parseEpub(
      await make([
        ['About This eBook', prose('about')],
        ['Title Page', prose('title')],
        ['Copyright Page', prose('copy')],
        ['Dedication Page', prose('ded')],
        ['Contents', prose('toc')],
        ['Acknowledgments', prose('thanks')],
        ['About the Author', prose('author')],
        ['Introduction', long('intro')],
      ]),
    )
    expect(mark(book).filter((x) => x.startsWith('<'))).toHaveLength(7)
    expect(mark(book).at(-1)).toBe('+ Introduction')
  })

  it('closes on apparatus wherever the lists happen to file it', async () => {
    // A book ending "... Newsletter Sign-up, Table of Contents, Copyright".
    // The last two are on the FRONT list, and the walk back used to stop
    // dead at them - leaving the index and the notes to be narrated.
    const book = await parseEpub(
      await make([
        ['1. Beginning', long('one')],
        ['Notes', long('notes')],
        ['Index', long('index')],
        ['About the Author', prose('author')],
        ['Newsletter Sign-up', prose('news')],
        ['Table of Contents', prose('toc')],
        ['Copyright', prose('copy')],
      ]),
    )
    expect(mark(book)).toEqual([
      '+ 1. Beginning',
      '> Notes',
      '> Index',
      '> About the Author',
      '> Newsletter Sign-up',
      '> Table of Contents',
      '> Copyright',
    ])
  })

  it('lets one short sign-off page begin the closing run', async () => {
    // A book ends on its publisher's page - "FT Press". Unrecognised, it
    // stopped the walk before it started and the index behind it was
    // narrated.
    const book = await parseEpub(
      await make([
        ['1. Beginning', long('one')],
        ['References: Works Cited', long('refs')],
        ['Index', long('index')],
        ['FT Press', ['A short note from the publisher.']],
      ]),
    )
    expect(mark(book)).toEqual([
      '+ 1. Beginning',
      '> References: Works Cited',
      '> Index',
      '> FT Press',
    ])
  })

  it('does not let a short last chapter end the book early', async () => {
    // The other side of that allowance. One short unrecognised page is
    // permitted only when real apparatus sits behind it; on its own it is
    // simply the last chapter.
    const book = await parseEpub(
      await make([
        ['1. Beginning', long('one')],
        ['2. A Final Note', ['That is all there is to say about it.']],
      ]),
    )
    expect(mark(book)).toEqual(['+ 1. Beginning', '+ 2. A Final Note'])
  })

  it('still refuses to treat an appendix as apparatus', async () => {
    // One book carries Appendices A through I of real content before its
    // acknowledgements.
    const book = await parseEpub(
      await make([
        ['1. Beginning', long('one')],
        ['Appendix G: Works by Napoleon Hill', long('g')],
        ['Acknowledgements', long('thanks')],
        ['Index', long('index')],
      ]),
    )
    expect(mark(book)).toEqual([
      '+ 1. Beginning',
      '+ Appendix G: Works by Napoleon Hill',
      '> Acknowledgements',
      '> Index',
    ])
  })
})
