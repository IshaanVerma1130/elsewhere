import { describe, expect, it } from 'vitest'
import { assembleBook, isFrontTitle, type DraftChapter } from '@/lib/epub/parse'
import { cleanTitle, headingCuts, outlineCuts, pageLabelsOf, pageTargets, snippetOf, type Entry, type Para } from '../chapters'
import { withoutFurniture } from '../furniture'
import type { PageModel, Run } from '../layout'

const body = (n = 1) => ({ text: `A paragraph of the chapter's own prose, number ${n}, long enough to stand for a page of it. `.repeat(6), level: null })
const head = (text: string, level: Para['level'] = 'h2'): Para => ({ text, level })
/** `n` pages of plain prose, with the given paragraphs added to chosen ones. */
const book = (n: number, on: Record<number, Para[]> = {}): Para[][] => Array.from({ length: n }, (_, i) => on[i + 1] ?? [body(i)])

describe('chapters from the outline', () => {
  it('begins a chapter at its own heading in the middle of a page, and leaves the tail of the one before where it was', () => {
    const pages = book(6, { 3: [body(), head('Chapter 2: Methods', 'h1'), body()] })
    const cuts = outlineCuts(
      [
        { title: 'Introduction', depth: 0, page: 1 },
        { title: 'Chapter 2: Methods', depth: 0, page: 3 },
      ],
      pages,
    )
    expect(cuts?.[1].at).toEqual({ page: 3, index: 1 })
  })

  it('keeps the chapter, not its first section, when both entries point at one page', () => {
    const entries: Entry[] = [
      { title: 'Chapter 1', depth: 0, page: 1 },
      { title: 'Chapter 2', depth: 0, page: 4 },
      { title: '2.1 Background', depth: 1, page: 4 },
      { title: 'Chapter 3', depth: 0, page: 8 },
    ]
    const cuts = outlineCuts(entries, book(12))
    expect(cuts?.map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3'])
  })

  it('gives a page shared by a unit and its first chapter to the chapter, whose heading is on it', () => {
    const pages = book(10, { 3: [head('C H A P T E R 1', 'h1'), head('Cells and the Body', 'h2'), body()] })
    const cuts = outlineCuts(
      [
        { title: 'Unit I: Introduction', depth: 0, page: 3 },
        { title: 'Chapter 1: Cells and the Body', depth: 1, page: null },
        { title: 'Human Physiology', depth: 2, page: 3 },
        { title: 'Chapter 2: Membranes', depth: 1, page: 6 },
      ],
      pages,
    )
    expect(cuts?.map((c) => [c.title, c.at.page])).toEqual([
      ['Chapter 1: Cells and the Body', 3],
      ['Chapter 2: Membranes', 6],
    ])
  })

  it('starts a chapter at its first section when its own bookmark leads past it', () => {
    const entries: Entry[] = [
      { title: 'Chapter 1', depth: 0, page: 6 },
      { title: 'Overview', depth: 1, page: 2 },
      { title: 'Chapter 2', depth: 0, page: 9 },
      { title: 'Overview 2', depth: 1, page: 8 },
    ]
    expect(outlineCuts(entries, book(12))?.map((c) => [c.title, c.at.page])).toEqual([
      ['Chapter 1', 2],
      ['Chapter 2', 8],
    ])
  })

  it('places an entry with no destination by its first section, or by its title', () => {
    const pages = book(10, { 7: [head('Results', 'h1'), body()] })
    const cuts = outlineCuts(
      [
        { title: 'Part A', depth: 0, page: null },
        { title: 'First section', depth: 1, page: 3 },
        { title: 'Part B', depth: 0, page: 5 },
        { title: 'Results', depth: 0, page: null },
      ],
      pages,
    )
    expect(cuts?.map((c) => [c.title, c.at.page])).toEqual([
      ['Part A', 3],
      ['Part B', 5],
      ['Results', 7],
    ])
  })

  it('stops at the level where chapters stay a few pages long, so a 3,000-entry outline is not 600 chapters', () => {
    // 20 units, 60 chapters, 600 sections over 400 pages.
    const entries: Entry[] = []
    for (let u = 0; u < 20; u += 1) {
      entries.push({ title: `Unit ${u}`, depth: 0, page: u * 20 + 1 })
      for (let c = 0; c < 3; c += 1) {
        entries.push({ title: `Chapter ${u}.${c}`, depth: 1, page: u * 20 + c * 6 + 2 })
        for (let s = 0; s < 10; s += 1) entries.push({ title: `Section ${u}.${c}.${s}`, depth: 2, page: u * 20 + c * 6 + 2 + (s % 5) })
      }
    }
    const cuts = outlineCuts(entries, book(400))!
    expect(Math.max(...cuts.map((c) => c.depth))).toBe(1)
    expect(cuts.length).toBeLessThanOrEqual(80)
  })

  it('cuts a flat outline at its numbered chapters: a Packt book had 141 chapters from 151 bookmarks on one level', () => {
    // Chapters and their sections side by side, 1.7 pages an entry, so no
    // level is coarser. The numbers say which are chapters; the publisher's
    // notes before them are cut one by one for the opening-pages logic, and
    // the preface's own parts are its sections.
    const titles: [string, number | null][] = [
      ['Credits', 3], ['Preface', null], ['What this book covers', 6], ['Questions', 8],
      ['The Rationale for Julia', null], ['The scope of Julia', 11], ['Summary', 13],
      ['1. Installing the Julia Platform', null], ['Installing Julia', 15], ['Summary', 20],
      ['2. Variables, Types, and Operations', null], ['Integers', 23], ['Summary', 30],
      ['3. Functions', null], ['Defining functions', 33], ['Summary', 38],
      ['Index', 40],
    ]
    const pages = book(41, { 4: [head('Preface', 'h1'), body()], 9: [head('The Rationale for Julia', 'h1'), body()], 14: [head('Chapter 1. Installing the Julia Platform', 'h1'), body()], 21: [head('Chapter 2. Variables, Types, and Operations', 'h1'), body()], 31: [head('Chapter 3. Functions', 'h1'), body()] })
    const cuts = outlineCuts(titles.map(([title, page]) => ({ title, depth: 0, page })), pages)
    expect(cuts?.map((c) => c.title)).toEqual([
      'Credits', 'Preface', 'The Rationale for Julia',
      '1. Installing the Julia Platform', '2. Variables, Types, and Operations', '3. Functions', 'Index',
    ])
  })

  it('is not used when it is one bookmark, one repeated tool marker, or mostly unplaceable', () => {
    const pages = book(30)
    expect(outlineCuts([{ title: 'The whole book', depth: 0, page: 1 }], pages)).toBeNull()
    const marker: Entry[] = Array.from({ length: 12 }, (_, i) => ({ title: i < 10 ? 'chintro' : `Real ${i}`, depth: 0, page: i * 2 + 1 }))
    expect(outlineCuts(marker, pages)).toBeNull()
    const lost: Entry[] = Array.from({ length: 10 }, (_, i) => ({ title: `Chapter ${i}`, depth: 0, page: i < 3 ? i * 5 + 1 : null }))
    expect(outlineCuts(lost, pages)).toBeNull()
  })
})

describe('chapters from headings', () => {
  const opener = (n: number, title: string): Para[] => [head(String(n), 'h2'), head(title, 'h3'), body(), body()]

  it('reads a chapter number and the title under it as one chapter, and passes over the numbered contents entries', () => {
    const contents: Para[] = [head('1', 'h2'), head('Slings and Arrows', 'h3'), head('2', 'h2'), head('Flesh and Stone', 'h3'), head('3', 'h2'), head('Kings', 'h3')]
    const pages = book(9, { 2: contents, 4: opener(1, 'Slings and Arrows'), 6: opener(2, 'Flesh and Stone'), 8: opener(3, 'Kings') })
    const cuts = headingCuts(pages, 1, 9)
    expect(cuts?.map((c) => [c.title, c.at.page])).toEqual([
      ['1. Slings and Arrows', 4],
      ['2. Flesh and Stone', 6],
      ['3. Kings', 8],
    ])
  })

  it('joins a chapter number set apart from its title in a smaller heading, cuts the preface from the front and the notes from the last chapter (Empire of the Sikhs: chapters 7 and 9, and the preface, were lost)', () => {
    // The number is an h3 beside titles that are h1s, so the other chapters are "N Title" lines.
    const chapter = (n: number, title: string): Para[] => [head(`${n} ${title}`, 'h1'), body(), body()]
    const pages = book(14, {
      2: [head('Acknowledgements', 'h3'), body(), body()],
      3: [head('Preface', 'h3'), body(), body()],
      4: chapter(1, 'The Legacy'),
      6: chapter(2, 'Drumbeat'),
      8: chapter(3, 'Emergence'),
      10: [head('4', 'h3'), head('Campaigns', 'h3'), body(), body()],
      12: [head('Notes', 'h3'), body(), body()],
    })
    expect(headingCuts(pages, 1, 14)?.map((c) => [c.title, c.at.page])).toEqual([
      ['Acknowledgements', 2],
      ['Preface', 3],
      ['1 The Legacy', 4],
      ['2 Drumbeat', 6],
      ['3 Emergence', 8],
      ['4 Campaigns', 10],
      ['Notes', 12],
    ])
  })

  it('cuts a paper at its h2s, since its one h1 is its title', () => {
    const pages = book(6, { 1: [head('A Paper About Hedging', 'h1'), body()], 2: [head('I. INTRODUCTION'), body()], 4: [head('II. METHOD'), body()], 6: [head('III. RESULTS'), body()] })
    expect(headingCuts(pages, 1, 6)?.map((c) => c.title)).toEqual(['I. INTRODUCTION', 'II. METHOD', 'III. RESULTS'])
  })

  it('finds nothing in a book with no headings worth cutting at', () => {
    expect(headingCuts(book(30), 1, 30)).toBeNull()
  })

  it('takes the debris off a title: spaced letters, a page counter, a trailing page number', () => {
    expect(cleanTitle('C H A P T E R 1 0')).toBe('CHAPTER 10')
    expect(cleanTitle('Skin & Fascias 41 / 1534')).toBe('Skin & Fascias')
    expect(cleanTitle('Further Reading 15')).toBe('Further Reading')
    expect(cleanTitle('Chapter 12')).toBe('Chapter 12')
  })
})

describe('page targets', () => {
  it('finds each page where its first words are, inside a paragraph the layout joined across the break, and gives a blank page its successor’s place', () => {
    const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda.\n\nA new paragraph begins here and goes on to say something else entirely.\n\nA new paragraph begins here again.'
    const targets = pageTargets(text, [
      { key: 'page-i', snippet: snippetOf('Alpha beta gamma delta epsilon') },
      { key: 'page-ii', snippet: snippetOf('eta theta iota kappa lambda.') },
      { key: 'page-iii', snippet: null },
      { key: 'page-1', snippet: snippetOf('A new paragraph begins here') },
      // The same opening words on the next page are the next occurrence, not the first again.
      { key: 'page-2', snippet: snippetOf('A new paragraph begins here') },
    ])
    expect(targets.map((t) => [t.key, text.slice(t.at, t.at + 5), t.at])).toEqual([
      ['page-i', 'Alpha', 0],
      ['page-ii', 'eta t', 36],
      ['page-iii', 'A new', 66],
      ['page-1', 'A new', 66],
      ['page-2', 'A new', 139],
    ])
  })

  it('points at the number in front of a chapter opener, not the word after it', () => {
    const text = 'Some earlier prose.\n\n2   Dependencies in Sentence Comprehension\n\nMore prose.'
    const [target] = pageTargets(text, [{ key: 'page-47', snippet: snippetOf('Dependencies in Sentence Comprehension') }])
    expect(text.slice(target.at, target.at + 3)).toBe('2  ')
  })

  it('labels a page by the PDF’s own label, and by its place in the file where the label is empty', () => {
    expect(pageLabelsOf(['i', '', '3'], 4)).toEqual(['i', '2', '3', '4'])
    expect(pageLabelsOf(null, 2)).toEqual(['1', '2'])
  })
})

describe('page targets in a book', () => {
  it('lands each page in the block that holds its first words, and ignores an EPUB document that happens to be called page-1', async () => {
    const first = 'The first paragraph of the chapter, which runs over a good few words and ends. '.repeat(3).trim()
    const second = 'The second paragraph begins on the next printed page and goes on for a while. '.repeat(3).trim()
    const text = `${first}\n\n${second}`
    const secondAt = first.length + 2
    const draft: DraftChapter = {
      title: 'One',
      depth: 0,
      unnamed: false,
      linear: true,
      parts: [
        {
          text,
          html: `<section><p>${first}</p><p>${second}</p></section>`,
          blocks: [
            { kind: 'p', start: 0, end: first.length, marks: [] },
            { kind: 'p', start: secondAt, end: text.length, marks: [] },
          ],
          targets: [
            { key: 'page-xii', at: 0 },
            { key: 'page-13', at: secondAt },
            { key: 'page-1.xhtml', at: secondAt },
          ],
        },
      ],
    }
    const book = await assembleBook({ title: 'T', author: null, chapters: [draft], loadCover: async () => null, loadImage: async () => null })
    expect(book.chapters[0].blocks.map((b) => b.pages)).toEqual([['xii'], ['13']])
  })
})

describe('furniture and chapter openers', () => {
  const run = (str: string, y: number): Run => ({ str, x: 50, y, w: str.length * 5, h: 10 })
  const model = (...runs: Run[]): PageModel => ({ width: 600, height: 800, runs })

  it('drops a running head that comes back and keeps a chapter opener set in the same words a hand lower', () => {
    // Facing pages carry "22 Dependencies" and "Dependencies 23" at the top; the opener "2 Dependencies" is the shape of the former.
    const pages = Array.from({ length: 12 }, (_, i) =>
      model(run(i % 2 ? `${i + 20} Dependencies in Comprehension` : `Dependencies in Comprehension ${i + 20}`, 40), run(`Body line ${i}, which is ordinary prose.`, 300)),
    )
    pages[5] = model(run('2 Dependencies in Comprehension', 100), run('Body line 5, which is ordinary prose.', 300))
    const kept = withoutFurniture(pages).map((p) => p.runs.map((r) => r.str))
    expect(kept[4]).toEqual(['Body line 4, which is ordinary prose.'])
    expect(kept[5]).toContain('2 Dependencies in Comprehension')
  })
})

describe('a publisher’s notes', () => {
  it('are apparatus when a technical publisher puts them first, and a plain chapter title is not', () => {
    for (const title of ['www.PacktPub.com', 'Support files, eBooks, discount offers, and more', 'Why subscribe?', 'About the Reviewers', 'Errata', 'Piracy', 'Customer support']) {
      expect(isFrontTitle(title), title).toBe(true)
    }
    // A book may have a chapter of either name.
    for (const title of ['Questions', 'Conventions', 'Summary']) expect(isFrontTitle(title), title).toBe(false)
  })
})
