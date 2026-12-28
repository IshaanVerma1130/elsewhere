import { PDFDocument, PDFHexString, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { NotesPdfEntry, NotesPdfModel } from './notes-pdf'
import { BRAND } from '@/lib/brand'

/**
 * Lays out a NotesPdfModel as an A4 PDF. Only ever reached through the
 * dynamic import in notes-pdf.ts, so pdf-lib and fontkit stay out of the
 * page's bundles.
 *
 * pdf-lib rather than @react-pdf/renderer (the plan's first choice): the
 * spike found react-pdf's pagination super-linear - 500 notes took 14 s to
 * lay out, 32 s with page numbers - and its page-number pass threw outright
 * once any text carried a line height. Here the layout is a single pass
 * over the entries.
 *
 * The faces are the product's own - Literata for the reader's words,
 * Archivo for the labels - embedded from public/fonts as TTF (the WOFF2
 * next/font serves cannot be embedded in a PDF), subset to the glyphs used.
 */

export type NotesPdfFonts = { literata: ArrayBuffer; literataSemibold: ArrayBuffer; archivo: ArrayBuffer }

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN_X = 56
const MARGIN_TOP = 56
const MARGIN_BOTTOM = 64
const BAR_W = 3
const BAR_GAP = 10
const BODY_X = MARGIN_X + BAR_W + BAR_GAP
const BODY_W = PAGE_W - MARGIN_X - BODY_X

const TEXT_SIZE = 10.5
const LABEL_SIZE = 8
const LEADING = TEXT_SIZE * 1.55
const ENTRY_GAP = 14
const LINE_GAP = 3

const INK = hex('#15130f')
const INK_SOFT = hex('#4b463d')
const INK_FAINT = hex('#665f52')
const RULE = hex('#d5cec0')

function hex(value: string): RGB {
  const n = parseInt(value.slice(1), 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

type Fonts = { text: PDFFont; semibold: PDFFont; label: PDFFont }

/**
 * Text widths, cached per font. fontkit shapes every string it measures,
 * which made measuring each word as it was placed the whole cost of a
 * 500-note export (seven seconds); books repeat their words, so a cache
 * takes it to a fraction of that. Widths scale linearly with size, so one
 * entry per string serves every size.
 */
const widths = new WeakMap<PDFFont, Map<string, number>>()
function measure(font: PDFFont, size: number, text: string): number {
  let cache = widths.get(font)
  if (!cache) widths.set(font, (cache = new Map()))
  let unit = cache.get(text)
  if (unit === undefined) {
    unit = font.widthOfTextAtSize(text, 1)
    cache.set(text, unit)
  }
  return unit * size
}

/**
 * The same cache for drawing. pdf-lib shapes every string it draws, again,
 * through fontkit - after the width cache above, that was nine tenths of
 * the time left. Encoding word by word and remembering each word's glyphs
 * gives the same bytes for a line (nothing kerns across a space) at a
 * fraction of the cost. The original encoder still sees every distinct
 * word once, which is what tells the subsetter which glyphs to keep.
 */
function cacheEncoding(font: PDFFont): PDFFont {
  const encode = font.encodeText.bind(font)
  const glyphs = new Map<string, string>()
  font.encodeText = (text: string) => {
    let out = ''
    for (const part of text.split(/( +)/)) {
      if (!part) continue
      let hex = glyphs.get(part)
      if (hex === undefined) {
        hex = encode(part).asString()
        glyphs.set(part, hex)
      }
      out += hex
    }
    return PDFHexString.of(out)
  }
  return font
}

/** A stretch of text with one look. */
type Run = { text: string; font: PDFFont; size: number; color: RGB; wash?: RGB; underline?: RGB }
/** A run placed on a line. */
type Piece = Run & { x: number; width: number }
type Line = Piece[]

/**
 * Greedy line breaking over mixed runs: the label and the passage share a
 * first line, as in the owner's format. Breaks only at spaces, never inside
 * a word unless the word alone is wider than the column. A newline in the
 * text is a hard break. Trailing spaces are not drawn, so a wash never
 * runs past the last word of a line.
 */
export function flow(runs: Run[], width: number): Line[] {
  const lines: Line[] = []
  let line: Line = []
  let x = 0
  const breakLine = () => {
    // Trim the trailing space, so a wash ends at the last word.
    const last = line[line.length - 1]
    if (last && last.text.endsWith(' ')) {
      const trimmed = last.text.replace(/ +$/, '')
      last.width = measure(last.font, last.size, trimmed)
      last.text = trimmed
    }
    lines.push(line)
    line = []
    x = 0
  }
  const place = (run: Run, text: string) => {
    const w = measure(run.font, run.size, text)
    const prev = line[line.length - 1]
    // Same look as the piece before it: extend it, so a wash is one
    // rectangle per line rather than one per word.
    if (prev && prev.font === run.font && prev.size === run.size && prev.color === run.color && prev.wash === run.wash && prev.underline === run.underline) {
      prev.text += text
      prev.width += w
    } else {
      line.push({ ...run, text, x, width: w })
    }
    x += w
  }
  for (const run of runs) {
    const paragraphs = run.text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n')
    paragraphs.forEach((para, p) => {
      if (p > 0) breakLine()
      // Words with the space that follows each, so a line can end on one.
      for (const word of para.match(/[^ ]+ *| +/g) ?? []) {
        const bare = word.replace(/ +$/, '')
        const bareW = measure(run.font, run.size, bare)
        if (x > 0 && x + bareW > width) {
          breakLine()
          if (word.trim() === '') continue
        }
        if (bareW > width) {
          // One word wider than the column (a URL, a long compound):
          // split it by characters rather than overflow the page.
          let chunk = ''
          for (const ch of word) {
            if (x + measure(run.font, run.size, chunk + ch) > width && (chunk || x > 0)) {
              if (chunk) place(run, chunk)
              breakLine()
              chunk = ''
            }
            chunk += ch
          }
          if (chunk) place(run, chunk)
          continue
        }
        place(run, x === 0 ? word.replace(/^ +/, '') : word)
      }
    })
  }
  if (line.length > 0) breakLine()
  return lines
}

/** An entry's blocks (Chapter, Highlight, Note), each a run of lines. */
function entryBlocks(entry: NotesPdfEntry, fonts: Fonts): Line[][] {
  const label = (text: string): Run => ({ text, font: fonts.label, size: LABEL_SIZE, color: INK_SOFT })
  const blocks: Line[][] = []
  if (entry.chapter) {
    blocks.push(
      flow([label('Chapter: '), { text: entry.chapter, font: fonts.semibold, size: TEXT_SIZE, color: INK }], BODY_W),
    )
  }
  blocks.push(
    flow(
      [
        label(`${entry.label}: `),
        {
          text: `“${entry.text}”`,
          font: fonts.text,
          size: TEXT_SIZE,
          color: INK,
          wash: entry.wash ? hex(entry.wash) : undefined,
          underline: entry.underline ? hex(entry.underline) : undefined,
        },
      ],
      BODY_W,
    ),
  )
  if (entry.note) {
    blocks.push(flow([label('Note: '), { text: entry.note, font: fonts.text, size: TEXT_SIZE, color: INK_SOFT }], BODY_W))
  }
  return blocks
}

function drawLine(page: PDFPage, line: Line, top: number) {
  const baseline = top - TEXT_SIZE
  for (const piece of line) {
    if (piece.wash && piece.text) {
      // From just under the descenders to just over the caps, so the
      // wash reads as a highlighter stroke and stacked lines do not merge.
      page.drawRectangle({
        x: BODY_X + piece.x - 1,
        y: baseline - piece.size * 0.3,
        width: piece.width + 2,
        height: piece.size * 1.28,
        color: piece.wash,
      })
    }
  }
  for (const piece of line) {
    if (!piece.text) continue
    page.drawText(piece.text, { x: BODY_X + piece.x, y: baseline, size: piece.size, font: piece.font, color: piece.color })
    if (piece.underline) {
      page.drawRectangle({
        x: BODY_X + piece.x,
        y: baseline - 2.2,
        width: piece.width,
        height: 1,
        color: piece.underline,
      })
    }
  }
}

export async function renderNotesPdf(model: NotesPdfModel, fontBytes: NotesPdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(`${model.title} — notes`)
  if (model.author) doc.setAuthor(model.author)
  doc.setCreator(BRAND.name)
  const fonts: Fonts = {
    text: cacheEncoding(await doc.embedFont(fontBytes.literata, { subset: true })),
    semibold: cacheEncoding(await doc.embedFont(fontBytes.literataSemibold, { subset: true })),
    label: cacheEncoding(await doc.embedFont(fontBytes.archivo, { subset: true })),
  }

  let page = doc.addPage([PAGE_W, PAGE_H])
  let y = PAGE_H - MARGIN_TOP
  const floor = MARGIN_BOTTOM
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H])
    y = PAGE_H - MARGIN_TOP
  }

  // Header: what this is, the book, when, how many.
  const headerRuns = (text: string, font: PDFFont, size: number, color: RGB) =>
    flow([{ text, font, size, color }], PAGE_W - 2 * MARGIN_X)
  page.drawText('HIGHLIGHTS & NOTES', { x: MARGIN_X, y: y - 7.5, size: 7.5, font: fonts.label, color: INK_FAINT })
  y -= 7.5 + 10
  for (const line of headerRuns(model.title, fonts.semibold, 20, INK)) {
    page.drawText(line[0]?.text ?? '', { x: MARGIN_X, y: y - 20, size: 20, font: fonts.semibold, color: INK })
    y -= 24
  }
  if (model.author) {
    for (const line of headerRuns(model.author, fonts.text, 11, INK_SOFT)) {
      page.drawText(line[0]?.text ?? '', { x: MARGIN_X, y: y - 11, size: 11, font: fonts.text, color: INK_SOFT })
      y -= 15
    }
  }
  y -= 6
  page.drawText(`Exported ${model.exportedOn} · ${model.count}`, {
    x: MARGIN_X,
    y: y - 8,
    size: 8,
    font: fonts.label,
    color: INK_FAINT,
  })
  y -= 8 + 14
  page.drawRectangle({ x: MARGIN_X, y, width: PAGE_W - 2 * MARGIN_X, height: 0.75, color: RULE })
  y -= 22

  const bodyHeight = PAGE_H - MARGIN_TOP - MARGIN_BOTTOM
  for (const entry of model.entries) {
    const blocks = entryBlocks(entry, fonts)
    const height = blocks.reduce((h, b, i) => h + b.length * LEADING + (i > 0 ? LINE_GAP : 0), 0)
    // Keep an entry together when it fits on a page at all; one too tall
    // for any page starts where it is and flows on, never leaving fewer
    // than two of its lines at the foot of a page.
    if (height > y - floor && (height <= bodyHeight || y - floor < 2 * LEADING)) newPage()
    const bar = hex(entry.bar)
    let barTop = y
    const closeBar = () => {
      page.drawRectangle({ x: MARGIN_X, y, width: BAR_W, height: barTop - y, color: bar })
    }
    blocks.forEach((block, b) => {
      if (b > 0) y -= LINE_GAP
      for (const line of block) {
        if (y - LEADING < floor) {
          closeBar()
          newPage()
          barTop = y
        }
        drawLine(page, line, y - (LEADING - TEXT_SIZE * 1.2) / 2)
        y -= LEADING
      }
    })
    closeBar()
    y -= ENTRY_GAP
  }

  // Running foot, once the page count is known.
  const pages = doc.getPages()
  pages.forEach((p, i) => {
    const folio = `${i + 1} / ${pages.length}`
    const titleW = PAGE_W - 2 * MARGIN_X - 60
    let title = model.title
    while (title.length > 1 && fonts.label.widthOfTextAtSize(title, 7.5) > titleW) title = `${title.slice(0, -2)}…`
    p.drawText(title, { x: MARGIN_X, y: 30, size: 7.5, font: fonts.label, color: INK_FAINT })
    p.drawText(folio, {
      x: PAGE_W - MARGIN_X - fonts.label.widthOfTextAtSize(folio, 7.5),
      y: 30,
      size: 7.5,
      font: fonts.label,
      color: INK_FAINT,
    })
  })

  return doc.save()
}
