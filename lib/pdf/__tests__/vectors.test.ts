import { describe, expect, it } from 'vitest'
import { imageBoxes, type Shape } from '../figures'
import { figureBoxes } from '../vectors'
import type { Run } from '../layout'

const run = (str: string, x: number, y: number, h = 10): Run => ({ str, x, y, w: str.length * h * 0.5, h })
const page = { width: 600, height: 800 }
const rule = (x0: number, y0: number, x1: number, y1: number): Shape => ({ box: { x0, y0, x1, y1 }, curvy: false, thin: true, filled: false })
const curve = (x0: number, y0: number, x1: number, y1: number): Shape => ({ box: { x0, y0, x1, y1 }, curvy: true, thin: false, filled: false })

describe('PDF figures drawn as paths', () => {
  it('takes a chart’s axis labels into its box, and leaves the caption and the body text out', () => {
    // A curve over two axes, a scale under it, an axis title, then the caption.
    const shapes = [curve(100, 300, 300, 400), rule(100, 400, 300, 401), rule(100, 300, 101, 400)]
    const runs = [
      run('and the pump recharges the fibre in time', 100, 280),
      run('0', 98, 412),
      run('100', 198, 412),
      run('Impulses per second', 140, 428),
      run('Figure 5-12 Heat production', 100, 446),
    ]
    const [box, ...rest] = figureBoxes(page, runs, [], shapes)
    expect(rest).toEqual([])
    expect(box.y1).toBeGreaterThanOrEqual(428)
    expect(box.y1).toBeLessThan(435)
    expect(box.y0).toBeGreaterThan(285)
  })

  it('leaves a heading, and the lines around a plain picture, out of the figure (a book’s chapter titles and the text beside its photographs were read as labels)', () => {
    const body = Array.from({ length: 8 }, (_, i) => run('some ordinary body text', 100, 100 + i * 14))
    const heading = run('Baker Street', 100, 296, 20)
    const [box] = figureBoxes(page, [...body, heading], [], [curve(100, 300, 300, 400)])
    expect(box.y0).toBeGreaterThanOrEqual(300)
    const photo = { x0: 100, y0: 300, x1: 300, y1: 400 }
    expect(figureBoxes(page, [...body, run('Hotel (2008)', 100, 412)], [photo], [])).toEqual([photo])
  })

  it('reads an axis title drawn twice for bold as one label (it was 51 characters, too long to be one)', () => {
    const runs = [run('Arterial pressure (mm Hg)', 120, 412), run('Arterial pressure (mm Hg)', 120.4, 412)]
    const [box] = figureBoxes(page, runs, [], [curve(100, 300, 300, 400)])
    expect(box.y1).toBeGreaterThanOrEqual(412)
  })

  it('does not take a ruled table, an underline or a box of prose for a figure', () => {
    // A grid of rules with words in its cells, a rule under a heading, and a
    // rounded box (a curve, as a callout is drawn) holding a paragraph.
    const grid = [rule(50, 100, 450, 101), rule(50, 130, 450, 131), rule(50, 160, 450, 161), rule(50, 100, 51, 161), rule(250, 100, 251, 161), rule(449, 100, 450, 161)]
    const heading = rule(50, 60, 300, 61)
    const callout = curve(50, 300, 450, 420)
    const runs = [
      run('Table 2 Results', 50, 90),
      run('Dose', 60, 120),
      run('Effect', 260, 120),
      run('The renal output curve was measured in dogs given the blocker', 60, 330),
      run('and the pressure that results is shown for each level of intake', 60, 350),
    ]
    expect(figureBoxes(page, runs, [], [...grid, heading, callout])).toEqual([])
  })

  it('keeps two drawings side by side apart when each has a caption of its own, and joins panels that share one', () => {
    const left = curve(50, 300, 270, 400)
    const right = curve(290, 300, 510, 400)
    const own = [run('Figure 1. Left', 50, 430), run('Figure 2. Right', 290, 430)]
    expect(figureBoxes(page, own, [], [left, right])).toHaveLength(2)
    expect(figureBoxes(page, [run('Figure 1. Both', 50, 430)], [], [left, right])).toHaveLength(1)
  })

  it('reads bars as a chart and the filled cells of a table, all one height, as not', () => {
    const bar = (x: number, h: number): Shape => ({ box: { x0: x, y0: 400 - h, x1: x + 20, y1: 400 }, curvy: false, thin: false, filled: true })
    const labels = [run('Q1', 100, 415), run('Q2', 140, 415)]
    expect(figureBoxes(page, labels, [], [bar(100, 30), bar(124, 60), bar(148, 45)])).toHaveLength(1)
    expect(figureBoxes(page, labels, [], [bar(100, 30), bar(124, 30), bar(148, 30)])).toEqual([])
  })

  it('takes a colour bar and its scale into the figure it sits under, and drops one that sits alone', () => {
    const panel = curve(100, 300, 300, 500)
    const bar = curve(120, 515, 280, 525)
    const scale = [run('-1.0', 118, 540), run('0.5', 270, 540)]
    const [box, ...rest] = figureBoxes(page, scale, [], [panel, bar])
    expect(rest).toEqual([])
    expect(box.y1).toBeGreaterThanOrEqual(540)
    expect(figureBoxes(page, scale, [], [bar])).toEqual([])
  })

  it('keeps a drawing a caption names even when it has no curve in it', () => {
    const frame: Shape = { box: { x0: 100, y0: 300, x1: 300, y1: 400 }, curvy: false, thin: false, filled: false }
    const runs = [run('Figure 3. The apparatus', 100, 430)]
    expect(figureBoxes(page, runs, [], [frame])).toHaveLength(1)
    expect(figureBoxes(page, [run('and so it goes on and on', 100, 430)], [], [frame])).toEqual([])
  })
})

describe('PDF drawn shapes', () => {
  it('reads ink from a page’s operations and leaves paper and tints out', () => {
    const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, fill: 5, stroke: 6, endPath: 7, clip: 8, setFillRGBColor: 9, setStrokeRGBColor: 10, setLineWidth: 11 }
    const path = (op: number, x0: number, y0: number, x1: number, y1: number, data: number[]) => ({ fn: OPS.constructPath, args: [op, [data], { 0: x0, 1: y0, 2: x1, 3: y1 }] })
    const ops = [
      { fn: OPS.setFillRGBColor, args: ['#f5eae5'] },
      path(OPS.fill, 0, 0, 200, 100, [0, 0, 0, 1, 200, 0, 1, 200, 100, 1, 0, 100, 4]),
      { fn: OPS.setStrokeRGBColor, args: ['#aa3344'] },
      { fn: OPS.setLineWidth, args: [4] },
      path(OPS.stroke, 10, 10, 110, 60, [0, 10, 10, 2, 40, 90, 80, 90, 110, 60]),
    ]
    const { shapes } = imageBoxes(
      { fnArray: ops.map((o) => o.fn), argsArray: ops.map((o) => o.args) },
      OPS as unknown as Record<string, number>,
      [1, 0, 0, 1, 0, 0],
      { width: 600, height: 800 },
    )
    expect(shapes).toEqual([{ box: { x0: 8, y0: 8, x1: 112, y1: 62 }, curvy: true, thin: false, filled: false }])
  })
})
