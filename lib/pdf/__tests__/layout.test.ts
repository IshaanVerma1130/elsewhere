import { describe, expect, it } from 'vitest'
import { fragmentsOf, joinParagraphs, paragraphsOf, runsOf, scanNotice, type PageModel, type Run } from '../layout'
import { withoutFurniture } from '../furniture'
import { UNMAPPED } from '../glyphs'

/** A run of 10pt type: each character 5 wide, so a 40-character line is 200 across. */
const run = (str: string, x: number, y: number, h = 10): Run => ({ str, x, y, w: str.length * h * 0.5, h })
const page = (runs: Run[]): PageModel => ({ width: 600, height: 800, runs })
const texts = (runs: Run[]) => joinParagraphs(paragraphsOf(page(runs))).map((p) => p.text)

describe('PDF layout', () => {
  it('names scanned pages instead of reading their fragments, and refuses a PDF that is all scans', () => {
    const prose = { chars: 1800, hasImage: false }
    const scan = { chars: 6, hasImage: true }
    const blank = { chars: 0, hasImage: false }
    expect(scanNotice([prose, scan, prose, blank, prose]).notice).toBe(
      'Page 2 is a scanned image with no text in it, so it is left out of the reading and the narration.',
    )
    expect(scanNotice([scan, scan, prose]).refuse).toBe(true)
  })

  it('drops the control characters a formula’s unmapped glyphs come through as (a NUL failed a paper’s upload)', () => {
    // Postgres refused the chapter: invalid byte sequence for encoding "UTF8": 0x00.
    const item = (str: string, x: number) => ({ str, width: 20, height: 10, transform: [10, 0, 0, 10, x, 700] })
    const runs = runsOf([item('sum\u0000 of x\u0001', 50), item('over n', 110)], [1, 0, 0, -1, 0, 800])
    expect(runs.map((r) => r.str)).toEqual(['sum of x', 'over n'])
  })

  it('keeps a glyph that is a whole item of its own as a mark, so the ligature it is can be read back (Empire of the Sikhs: "figures" read "gures")', () => {
    const item = (str: string, x: number) => ({ str, width: 20, height: 10, transform: [10, 0, 0, 10, x, 700] })
    const runs = runsOf([item('a', 50), item('\u0000', 70), item('er', 90)], [1, 0, 0, -1, 0, 800])
    expect(runs.map((r) => r.str)).toEqual(['a', UNMAPPED, 'er'])
  })

  it('keeps the room a space item takes, so a justified line is not cut into fragments at every word (Empire of the Sikhs: three paragraphs became tables)', () => {
    // A line of italics comes as a word, a 12.6 space of its own, a word. The
    // space is a little under a line high (16), and left out it is a gap wide
    // enough to cut the line: each word a fragment, and the line, under rows
    // that have one cut of their own, a table's row.
    const item = (str: string, x: number, width: number, height = 16) => ({ str, width, height, transform: [16, 0, 0, 16, x, 600] })
    const runs = runsOf([item('Rulers', 53.6, 39.4), item(' ', 93, 12.6, 0), item('of', 103.1, 11.7), item(' ', 114.8, 12.6, 0), item('India:', 124.9, 37.1)], [1, 0, 0, -1, 0, 842])
    expect(runs.map((r) => r.str)).toEqual(['Rulers ', 'of ', 'India:'])
    expect(fragmentsOf(runs)).toHaveLength(1)
  })

  it('keeps the gap between two cells of a table, so the first cell is not run into the second (arXiv 2611.09896: Table I read as one line of prose)', () => {
    // A cell ends, a whitespace item the width of the whole gap follows, and the next cell starts.
    // Absorbing that item into the first run made the cells touch, so the table was not split.
    const item = (str: string, x: number, width: number, height = 8) => ({ str, width, height, transform: [8, 0, 0, 8, x, 600] })
    const runs = runsOf([item('Unit of work', 49, 47), item(' ', 96, 47), item('An utterance', 143.2, 80)], [1, 0, 0, -1, 0, 842])
    expect(runs.map((r) => r.str)).toEqual(['Unit of work', 'An utterance'])
  })

  it('keeps the hyphen of a compound the line broke at: "larger-" over "than-life"', () => {
    const lines = ['writing about a larger-', 'than-life figure like Ranjit Singh was a task', 'and a word hyphen-', 'ated in the middle of its text.']
    expect(texts(lines.map((s, i) => run(s, 50, 100 + i * 12)))[0]).toBe('writing about a larger-than-life figure like Ranjit Singh was a task and a word hyphenated in the middle of its text.')
  })

  it('reads a title, then the left column, then the right, and mends the sentence the gutter broke', () => {
    // Both columns sit on the same baselines, as a journal sets them: read
    // across, every line of the left runs into the line beside it.
    const left = ['The left column opens the argument here', 'and carries it for a second line, then', 'breaks its last sentence in the mid-']
    const right = ['dle of a word, which the right column', 'finishes before it says anything more.', 'Then the right column ends the page.']
    const runs = [
      run('A Title Set Across Both Columns Of The Page', 60, 60, 20),
      ...left.map((s, i) => run(s, 50, 120 + i * 12)),
      ...right.map((s, i) => run(s, 310, 120 + i * 12)),
    ]
    expect(texts(runs)).toEqual([
      'A Title Set Across Both Columns Of The Page',
      `${left[0]} ${left[1]} breaks its last sentence in the middle of a word, which the right column ${right[1]} ${right[2]}`,
    ])
  })

  it('does not take loosely justified prose for columns (the memoir read as two columns on 266 of 381 pages)', () => {
    // Justified type with wide word spaces: every line is cut into pieces at
    // its own places, and on three of the eight lines a space falls at the
    // same place. Counted by the piece, five pieces in twenty-one cross that
    // place and it passes for a gutter; counted by the line, five in eight do.
    const piece = (line: number, x0: number, x1: number) => run(`${line}`.repeat((x1 - x0) / 5), x0, 100 + line * 12)
    const cuts: [number, number][][] = [
      [[130, 142], [340, 352]],
      [[245, 262]],
      [[160, 172], [310, 322]],
      [[190, 202], [370, 382]],
      [[245, 262]],
      [[145, 157], [395, 407]],
      [[175, 187], [325, 337]],
      [[245, 262]],
    ]
    const lines = cuts.map((gaps, line) => {
      const edges = [50, ...gaps.flat(), 445]
      return gaps.concat([[0, 0]]).map((_, k) => piece(line, edges[k * 2], edges[k * 2 + 1]))
    })
    expect(texts(lines.flat())).toEqual([lines.map((pieces) => pieces.map((r) => r.str).join(' ')).join(' ')])
  })

  it('drops a distributor’s stamp that comes back every thirtieth page, too far apart to be a running head’s neighbours (Empire of the Sikhs)', () => {
    const pages = Array.from({ length: 150 }, (_, n) => {
      const stamp = n % 30 === 5 ? [run('PDF created by Rajesh Arya - Gujarat', 150, 760 - (n % 2) * 20)] : []
      return page([run(`Page ${n} has its own prose, long enough to stand as a line.`, 50, 300), ...stamp])
    })
    const kept = withoutFurniture(pages).flatMap((p) => p.runs.map((r) => r.str))
    expect(kept.filter((s) => s.startsWith('PDF created'))).toEqual([])
    expect(kept).toHaveLength(150)
  })

  it('drops a running head that comes back with a new page number, and keeps the line under it', () => {
    const pages = [3, 4, 5, 6].map((n) =>
      page([run(`${n}`, 50, 40), run('A Chapter of the Book', 250, 40), run(`Page ${n} opens with words of its own.`, 50, 130)]),
    )
    const kept = withoutFurniture(pages).map((p) => p.runs.map((r) => r.str))
    expect(kept).toEqual([3, 4, 5, 6].map((n) => [`Page ${n} opens with words of its own.`]))
  })

  it('starts a paragraph at a first-line indent, a one-line paragraph included, where no space is left between paragraphs', () => {
    const lines: [string, number][] = [
      ['The first paragraph stands at the margin', 50],
      ['and ends on its second line.', 50],
      ['A second opens with an indent and', 62],
      ['runs on for one more line.', 50],
      ['One line makes the third.', 62],
      ['The fourth follows it straight away', 62],
      ['and closes the page at the margin.', 50],
      ['with one more line to make a margin.', 50],
    ]
    expect(texts(lines.map(([s, x], i) => run(s, x, 100 + i * 12)))).toEqual([
      'The first paragraph stands at the margin and ends on its second line.',
      'A second opens with an indent and runs on for one more line.',
      'One line makes the third.',
      'The fourth follows it straight away and closes the page at the margin. with one more line to make a margin.',
    ])
  })
})

describe('drop caps', () => {
  it('puts a drop cap on the paragraph it opens, not the centred heading above it (arXiv 2611.09896: "EI. Introduction")', () => {
    // A heading sits above the paragraph and inside the cap's height, centred. Before the fix the
    // cap joined it, because the heading was the first line in that vertical window. A cap's lines
    // start just past its own right edge, so the heading (far to the right) is not one of them.
    const cap = { ...run('E', 49, 417.7, 28.6), w: 21.6 }
    const out = texts([
      run('I. Introduction', 265, 390),
      run('VERY computing abstraction that has mattered', 72, 404.6),
      run('interaction for engineering. Early programming', 72, 416.5),
      run('algorithms into machine instructions', 49, 428.5),
      cap,
    ])
    expect(out.join(' ')).not.toContain('EI.')
    expect(out.join(' ')).toContain('EVERY computing')
  })
})
