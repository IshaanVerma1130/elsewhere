/**
 * Where a PDF page's pictures are.
 *
 * A page's drawing is a list of operations, and a picture is painted into
 * the unit square of whatever space the operations before it have set up.
 * Following those (save, restore, transform, and the forms that nest them)
 * gives each picture's box on the page as the reader sees it.
 *
 * Not every image is a figure. A scan paints one across the whole page, and
 * a rule or a bullet is an image a few points across; neither is kept. A
 * picture cut into strips or tiles, as large ones often are, is put back
 * together as one box.
 */

export type Box = { x0: number; y0: number; x1: number; y1: number }

/**
 * What a picture is of. A figure (the default) is a chart, a diagram or an
 * image from the page; the others are text-like regions shown as pictures
 * because they cannot be read aloud sensibly: a display equation, or a table
 * that could not be rebuilt (lib/pdf/tables.ts, equations.ts).
 */
export type PictureKind = 'equation' | 'table'
export type Picture = Box & { kind?: PictureKind }

/** A straight ruling line on the page: a table's rule, the stroke of a bracket. Never one inside a figure. */
export const MIN_RULE = 14

type Matrix = [number, number, number, number, number, number]

const multiply = (m: Matrix, n: number[]): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

/** Smaller than this either way, in points, and it is an ornament. */
const MIN_SIDE = 36
/** More of the page than this, and it is the page itself: a scan, or a background. */
const MAX_PAGE_SHARE = 0.85
/** Boxes this close, in points, are pieces of one picture. */
const JOIN = 3

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
const near = (p: Box, q: Box) => p.x0 <= q.x1 + JOIN && q.x0 <= p.x1 + JOIN && p.y0 <= q.y1 + JOIN && q.y0 <= p.y1 + JOIN

/**
 * A path drawn in ink (not white paper, not a pale tint), for telling a
 * chart from a box or a rule.
 */
export type Shape = {
  box: Box
  /** Has a curve or a slanted line: not a rectangle, a rule or a frame. */
  curvy: boolean
  /** A rule: a few points either way, however heavy the pen that drew it. */
  thin: boolean
  /** A block of colour, not an outline: a bar, not a cell's border. */
  filled: boolean
}

/** pdf.js's path data opcodes (its DrawOPS). */
const MOVE = 0
const LINE = 1
const CURVE = 2
const QUAD = 3
const CLOSE = 4

/** Lighter than this, by luma, and a fill is paper or a tint behind things, not ink. */
const PALE = 0.85
/** A rule is no more than this many points across. */
const RULE = 1.5

const luma = (hex: unknown) => {
  const m = typeof hex === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) : null
  return m ? (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255 : 0
}

/** Whether a path's data has anything but axis-aligned lines. */
function curvyPath(data: ArrayLike<number>): boolean {
  let x = 0
  let y = 0
  for (let i = 0; i < data.length; ) {
    const op = data[i]
    if (op === MOVE) {
      x = data[i + 1]
      y = data[i + 2]
      i += 3
    } else if (op === LINE) {
      if (Math.abs(data[i + 1] - x) > 0.5 && Math.abs(data[i + 2] - y) > 0.5) return true
      x = data[i + 1]
      y = data[i + 2]
      i += 3
    } else if (op === CURVE) return true
    else if (op === QUAD) return true
    else if (op === CLOSE) i += 1
    else return false
  }
  return false
}

const bounds = (m: Matrix, x0: number, y0: number, x1: number, y1: number): Box => {
  const xs = [m[0] * x0 + m[2] * y0 + m[4], m[0] * x1 + m[2] * y0 + m[4], m[0] * x0 + m[2] * y1 + m[4], m[0] * x1 + m[2] * y1 + m[4]]
  const ys = [m[1] * x0 + m[3] * y0 + m[5], m[1] * x1 + m[3] * y0 + m[5], m[1] * x0 + m[3] * y1 + m[5], m[1] * x1 + m[3] * y1 + m[5]]
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

/**
 * The boxes of a page's pictures, top to bottom, and whether an image lies
 * across the whole page (`backdrop`: the page is a scan, or is set on one).
 * `viewport` is the page's transform to displayed space (as for the text);
 * `page` its displayed size. `shapes` are the page's drawn paths, which
 * lib/pdf/vectors.ts reads for charts and diagrams.
 */
export function imageBoxes(
  ops: { fnArray: number[]; argsArray: unknown[] },
  OPS: Record<string, number>,
  viewport: number[],
  page: { width: number; height: number },
): { boxes: Box[]; backdrop: boolean; shapes: Shape[] } {
  const paints = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject])
  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  type State = { ctm: Matrix; clip: Box | null; fill: number; stroke: number; width: number }
  let st: State = { ctm: viewport as Matrix, clip: null, fill: 0, stroke: 0, width: 1 }
  const stack: State[] = []
  const found: Box[] = []
  const shapes: Shape[] = []
  let pendingClip: Box | null = null
  const addShape = (box: Box, curvy: boolean, filled: boolean, drawn: Box = box) => {
    if (!(box.x1 > box.x0 || box.y1 > box.y0)) return
    // Too narrow to bend: a rule whose path wobbles by a fraction of a point is still a rule.
    const thin = Math.min(drawn.x1 - drawn.x0, drawn.y1 - drawn.y0) < RULE
    shapes.push({ box, curvy: curvy && !thin, filled, thin })
  }
  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i] as unknown[] | null
    if (fn === OPS.save) stack.push(st)
    else if (fn === OPS.restore) st = stack.pop() ?? st
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) st = { ...st, ctm: multiply(st.ctm, args as number[]) }
    else if (fn === OPS.paintFormXObjectBegin) {
      // A form is drawn in a space of its own, and puts back the one it found.
      stack.push(st)
      const matrix = Array.isArray(args) ? args[0] : null
      if (Array.isArray(matrix) && matrix.length >= 6) st = { ...st, ctm: multiply(st.ctm, matrix as number[]) }
    } else if (fn === OPS.paintFormXObjectEnd) st = stack.pop() ?? st
    else if (fn === OPS.setFillRGBColor && Array.isArray(args)) st = { ...st, fill: luma(args[0]) }
    else if (fn === OPS.setStrokeRGBColor && Array.isArray(args)) st = { ...st, stroke: luma(args[0]) }
    else if (fn === OPS.setLineWidth && Array.isArray(args) && typeof args[0] === 'number') st = { ...st, width: args[0] }
    else if (fn === OPS.constructPath && Array.isArray(args) && Array.isArray(args[1]) && args[2]) {
      const mm = args[2] as Record<number, number>
      const painted = args[0] as number
      const box = bounds(st.ctm, mm[0], mm[1], mm[2], mm[3])
      if (painted === OPS.endPath) pendingClip = box
      else {
        const curvy = curvyPath((args[1] as ArrayLike<number>[])[0] ?? [])
        if (fills.has(painted) && st.fill < PALE) addShape(box, curvy, true)
        if (strokes.has(painted) && st.stroke < PALE) {
          const half = (st.width * Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2]))) / 2
          addShape({ x0: box.x0 - half, y0: box.y0 - half, x1: box.x1 + half, y1: box.y1 + half }, curvy, false, box)
        }
      }
    } else if (fn === OPS.clip || fn === OPS.eoClip) {
      if (pendingClip) st = { ...st, clip: pendingClip }
      pendingClip = null
    } else if (fn === OPS.shadingFill && st.clip) addShape(st.clip, true, true)
    else if (paints.has(fn)) {
      const ctm = st.ctm
      const xs = [ctm[4], ctm[0] + ctm[4], ctm[2] + ctm[4], ctm[0] + ctm[2] + ctm[4]]
      const ys = [ctm[5], ctm[1] + ctm[5], ctm[3] + ctm[5], ctm[1] + ctm[3] + ctm[5]]
      found.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) })
    }
  }

  const whole = (b: Box) => area(b) > page.width * page.height * MAX_PAGE_SHARE
  const onPage = found
    .map((b) => ({ x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(page.width, b.x1), y1: Math.min(page.height, b.y1) }))
    .filter((b) => area(b) > 0)
  // An image across the whole page is set aside first. It touches every
  // other, and joined with them it would take the page's real pictures with it.
  const backdrop = onPage.some(whole)

  // Pieces of one picture, made one box. Repeated until nothing more joins:
  // a join can bring two boxes within reach that were not before.
  const boxes = onPage.filter((b) => !whole(b))
  for (let joined = true; joined; ) {
    joined = false
    for (let i = 0; i < boxes.length && !joined; i += 1) {
      for (let k = i + 1; k < boxes.length && !joined; k += 1) {
        if (!near(boxes[i], boxes[k])) continue
        boxes[i] = {
          x0: Math.min(boxes[i].x0, boxes[k].x0),
          y0: Math.min(boxes[i].y0, boxes[k].y0),
          x1: Math.max(boxes[i].x1, boxes[k].x1),
          y1: Math.max(boxes[i].y1, boxes[k].y1),
        }
        boxes.splice(k, 1)
        joined = true
      }
    }
  }

  return {
    boxes: boxes.filter((b) => b.x1 - b.x0 >= MIN_SIDE && b.y1 - b.y0 >= MIN_SIDE && !whole(b)).sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0),
    // A scan cut into tiles is a backdrop too, once its tiles are one.
    backdrop: backdrop || boxes.some(whole),
    shapes,
  }
}
