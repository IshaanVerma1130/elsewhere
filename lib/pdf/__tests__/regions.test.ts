import { describe, expect, it } from 'vitest'
import { joinParagraphs, paragraphsOf, type PageModel, type Run } from '../layout'

/** A run of type `h` points tall: each character half as wide, so a 40-character line is 200 across at 10. */
const run = (str: string, x: number, y: number, h = 10, more: Partial<Run> = {}): Run => ({ str, x, y, w: str.length * h * 0.5, h, ...more })
/** `rules: []` says the page's drawing was read, which is what lets tables and equations be looked for. */
const page = (runs: Run[]): PageModel => ({ width: 600, height: 800, runs, rules: [] })
const read = (runs: Run[]) => joinParagraphs(paragraphsOf(page(runs)))

/** Lines of prose at the margin, so that the column has a left edge and a right one. */
const prose = (y: number, n = 1) =>
  Array.from({ length: n }, (_, i) => run('The measured values are listed below and discussed after', 100, y + i * 14))

describe('PDF tables', () => {
  it('takes rows of short cells on common edges for a table, which becomes a picture, and leaves the prose round it alone', () => {
    const cell = (c: number, r: number, text: string) => run(text, [100, 250, 350][c], 200 + r * 14)
    const rows = [
      ['Class', 'Low', 'High'],
      ['agreement', '0.00', '1.70'],
      ['reflexives', '-1.40', '4.00'],
      ['reciprocals', '-1.90', '0.70'],
    ]
    const out = read([...prose(120, 2), ...rows.flatMap((r, i) => r.map((t, c) => cell(c, i, t))), ...prose(300, 2)])

    expect(out.map((p) => (p.figure?.kind === 'table' ? 'picture' : 'p'))).toEqual(['p', 'picture', 'p'])
    expect(out.some((p) => p.table)).toBe(false)
    expect(out.map((p) => p.text).join(' ')).not.toMatch(/reflexives|reciprocals/)
  })

  it('does not take two columns of prose for a table with two wide cells in every row', () => {
    const left = ['The left column opens the argument here', 'and carries it for a second line, then', 'goes on for a third line of the text']
    const right = ['dle of a word, which the right column', 'finishes before it says anything more.', 'Then the right column ends the page.']
    const out = read([...left.map((s, i) => run(s, 50, 120 + i * 14)), ...right.map((s, i) => run(s, 310, 120 + i * 14))])
    expect(out.some((p) => p.table || p.figure)).toBe(false)
  })

  it('never reads a table it cannot rebuild as loose words: it becomes a picture and its words leave the text (D5)', () => {
    // A captioned table whose middle column is centred in cells of every width:
    // the columns do not line up on any edge, so the grid would be a guess.
    const mid = [
      [262, 'Value'],
      [250, 'one hundred'],
      [272, 'twelve'],
      [258, 'forty-seven point five'],
    ] as const
    const runs = [
      run('Table 2. Results by group', 100, 180),
      ...mid.flatMap(([x, t], i) => [run(['Group', 'North', 'South', 'West'][i], 100, 200 + i * 14), run(t, x, 200 + i * 14), run(['Count', '12', '9', '31'][i], 400, 200 + i * 14)]),
      ...prose(300),
    ]
    const out = read(runs)
    const picture = out.find((p) => p.figure?.kind === 'table')
    expect(picture).toBeDefined()
    expect(out.some((p) => p.table)).toBe(false)
    expect(out.map((p) => p.text).join(' ')).not.toMatch(/North|forty-seven/)
    // The caption stays above it, as text.
    expect(out[0].text).toBe('Table 2. Results by group')
  })

  it('leaves a column of dashes and its items as a list, not a table (a list of applications became four tables)', () => {
    const items = ['as-built measurement of plants', 'deformation measurements', 'pipework and tunnel work', 'mining and quarrying sites']
    const out = read(items.flatMap((t, i) => [run('–', 100, 200 + i * 14), run(t, 125, 200 + i * 14)]))
    expect(out.some((p) => p.table)).toBe(false)
    expect(out.map((p) => p.text).join(' ')).toContain('mining and quarrying sites')
  })

  it('shows a matrix of bare numbers as a picture of an equation, not as a table to be read cell by cell', () => {
    const rows = [
      ['1.0870', '-0.0163', '-0.0061'],
      ['-0.0100', '1.0870', '-0.0100'],
      ['-0.0078', '-0.0208', '1.1111'],
    ]
    const out = read([...prose(120, 2), ...rows.flatMap((r, i) => r.map((t, c) => run(t, [200, 270, 340][c], 200 + i * 14))), ...prose(300, 2)])
    expect(out.some((p) => p.table)).toBe(false)
    expect(out.filter((p) => p.figure?.kind === 'equation')).toHaveLength(1)
  })
})

describe('PDF display equations', () => {
  const math = { math: true }

  it('shows a set-apart line, its stacked fraction and its number as one picture, and keeps the number out of the prose', () => {
    // The paper's equation (2): a fraction stacked over its bar, an
    // equation number at the margin. The numerator and denominator are lines
    // of their own, which flattened to "17 15 ln 2" in the text.
    const runs = [
      ...prose(100, 2),
      run('17', 285, 200, 7),
      run('‖K‖ ≤', 230, 208, 10, math),
      run('ln R,', 330, 208, 10, math),
      run('15 ln 2', 275, 218, 7),
      run('(2)', 470, 208),
      ...prose(260, 2),
    ]
    const out = read(runs)

    const equation = out.find((p) => p.figure?.kind === 'equation')
    expect(equation).toBeDefined()
    expect(equation?.figure?.box.y0).toBeLessThan(200)
    expect(equation?.figure?.box.y1).toBeGreaterThan(218)
    expect(out.filter((p) => !p.figure).map((p) => p.text).join(' ')).not.toMatch(/\(2\)|17|ln/)
    expect(out.filter((p) => !p.figure)).toHaveLength(2)
  })

  it('reads an abstract\'s display formula, set smaller than the body, as one picture (BUG: its fraction was flattened into the prose as "17 ... 15 ln 2")', () => {
    // An abstract is set smaller than the body and indented from its margins,
    // so its display is below the body's type. The line of prose after it
    // ("... sup n = 17/15.") starts at the abstract's margin and is not
    // centred on it: that line stays prose.
    const abstract = (y: number, text: string) => run(text, 130, y, 8)
    const runs = [
      abstract(100, 'The measured values are listed below and discussed after'),
      abstract(110, 'uniform estimate'),
      run('17', 233, 118, 8),
      run('‖K‖ ≤ ln R', 222, 128, 8, math),
      run('15 ln 2', 230, 137, 8),
      run('sup n = 17/15.', 130, 150, 8),
      abstract(160, 'The measured values are listed below and discussed after'),
      ...prose(200, 8),
    ]
    const out = read(runs)

    const equations = out.filter((p) => p.figure?.kind === 'equation')
    expect(equations).toHaveLength(1)
    // The short line above stands beside the numerator, not over it: the picture keeps the numerator's top.
    expect(equations[0].figure?.box.y0).toBeLessThanOrEqual(110)
    expect(equations[0].figure?.box.y1).toBeGreaterThan(137)
    expect(out.filter((p) => !p.figure).map((p) => p.text).join(' ')).toMatch(/sup n = 17\/15\./)
  })


  it('finds a stacked fraction by its drawn bar, however it is indented or sized (a fraction flush with the margin was read as prose)', () => {
    // Numerator and denominator at the column's margin, small, with a bar
    // between them: nothing about their place or size says "display", the
    // bar does. Without the bar the same words are prose.
    const runs = [...prose(100, 2), run('a + b', 100, 200, 7), run('c + d', 100, 211, 7), ...prose(260, 2)]
    const bar = { x0: 100, y0: 204.6, x1: 128, y1: 205 }
    const withBar = joinParagraphs(paragraphsOf({ width: 600, height: 800, runs, rules: [bar] }))
    expect(withBar.filter((p) => p.figure?.kind === 'equation')).toHaveLength(1)
    expect(withBar.filter((p) => !p.figure).map((p) => p.text).join(' ')).not.toMatch(/a \+ b|c \+ d/)
    expect(read(runs).some((p) => p.figure)).toBe(false)
  })

  it('keeps a numbered fraction whole when its number is stretched into the equation: (22) in Lemma 3 was cut into two clipped pictures', () => {
    // The number is a run at the margin whose width runs on to the equation,
    // so it is never a fragment of its own and the line it heads looked like
    // prose at the margin. The fraction's rows above and below were then
    // pictures by themselves and the middle line was left in the text.
    const runs = [
      ...prose(100, 2),
      run('M + 1', 285, 200, 10, math),
      run('(22) ', 100, 208, 10, { w: 126 }),
      run('‖K‖ = ', 226, 208, 10, math),
      run('β,', 370, 208, 10, math),
      run('2M', 282, 216, 10, math),
      ...prose(260, 2),
    ]
    const out = read(runs)

    const equations = out.filter((p) => p.figure?.kind === 'equation')
    expect(equations).toHaveLength(1)
    expect(equations[0].figure?.box.y0).toBeLessThan(200)
    expect(equations[0].figure?.box.y1).toBeGreaterThan(216)
    expect(out.filter((p) => !p.figure).map((p) => p.text).join(' ')).not.toMatch(/\(22\)|‖K‖/)
  })
  it('crops a numbered equation to the right of its number: a sentence below it, indented a little, pulled the crop left over "(21)"', () => {
    // "By definition, λ = …, hence" has an equals sign and a Greek letter, so
    // it passed for a line of the equation above it. It starts a paragraph's
    // indent in from the margin, left of the number's right edge, which made
    // the picture begin inside "(21)" and show half of it.
    const runs = [
      ...prose(100, 2),
      run('1', 285, 200, 7),
      run('‖K‖ ≤', 230, 208, 10, math),
      run('ln R', 330, 208, 10, math),
      run('(21)', 100, 208, 10),
      run('By definition, λ(ℓ) = 3, hence', 112, 222, 10),
      ...prose(260, 2),
    ]
    const picture = read(runs).find((p) => p.figure?.kind === 'equation')

    expect(picture).toBeDefined()
    // The number ends at 120, and the crop is padded by a few points.
    expect(picture!.figure!.box.x0).toBeGreaterThanOrEqual(115)
  })

  it('leaves a sum with limits that sits inside a line of prose where it is (its limits are rows of their own)', () => {
    const runs = [
      run('then every n can be uniquely expressed as n = and only finitely many digits', 100, 100),
      // The sum's own row: shorter than the line, inside its width, and overlapping it.
      run('∑', 330, 106, 10, { math: true }),
      run('k=0', 332, 114, 7, { math: true, shift: 'sub' }),
      ...prose(130, 2),
    ]
    expect(read(runs).some((p) => p.figure)).toBe(false)
  })

  it('does not take a listing for equations however many symbols it has', () => {
    const code = ['x = y + 1', 'z = x * 2', 'w = z - x']
    const out = read([...prose(100, 2), ...code.map((t, i) => run(t, 160, 160 + i * 14, 10, { mono: true })), ...prose(220, 1)])
    expect(out.some((p) => p.figure)).toBe(false)
  })
})
