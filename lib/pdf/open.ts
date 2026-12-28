import { mendGlyphs } from './glyphs'
import { backPagesFrom, frontPages, pageKind } from '@/lib/pdf/matter'
import { assembleBook, BACK_MATTER_TITLE, chapterCollector, isBackTitle, EpubParseError, type DraftChapter, type ParsedBook, type Part } from '@/lib/epub/parse'
import type { Block, WEl } from '@/lib/epub/html-to-text'
import { walkSection } from '@/lib/book/text-walk'
import { PART_CLASS } from '@/lib/book/css-clean'
import { joinParagraphs, paragraphsOf, runsOf, scanNotice, withMeaningfulMono, type PageModel, type Run, type TextItem } from './layout'
import { withoutFurniture } from './furniture'
import { styleOfFont, type Style } from './fonts'
import { elementsOf, levelsOf } from './structure'
import { htmlOf } from './html'
import { imageBoxes, MIN_RULE, type Box, type PictureKind } from './figures'
import { figureBoxes } from './vectors'
import { before, headingCuts, outlineCuts, pageLabelsOf, pageTargets, snippetOf, type Cut, type Entry, type Para, type Slot } from './chapters'

/**
 * Opening a PDF at upload, in the browser, with PDF.js.
 *
 * A PDF has no markup, so markup is made for it: the page layout is read
 * (lib/pdf/layout.ts: running heads out, columns in order, paragraphs
 * mended across them), each paragraph is told for what it is
 * (lib/pdf/structure.ts), and the result is written as plain HTML
 * (lib/pdf/html.ts). From there a PDF is a book like any other: the same
 * text walk reads its words, and the reader shows its markup.
 *
 * Chapters come from the PDF's outline when it resolves, else from its
 * headings, else from runs of pages (lib/pdf/chapters.ts), and each page's
 * first words are a place a reader can be taken to. Pages that are scanned images are left out and named in a notice,
 * rather than narrating the stray characters they hold; a PDF that is all
 * scans is refused with that reason.
 */

const BASE = '/vendor/foliate/vendor/pdfjs/'
/** Without an outline, a chapter is this many pages. */
const PAGES_PER_CHAPTER = 10
/**
 * The most pictures kept from one PDF. Each is a page drawn and cut at
 * upload and a file stored for good, and a 1,500-page atlas has a thousand.
 * Past this a picture is left out and its caption stays, as text.
 */
const MAX_FIGURES = 300
/**
 * The most equations and unrebuilt tables kept as pictures from one PDF, on
 * top of MAX_FIGURES: a maths textbook has a display equation every few
 * lines, each a small picture a few kilobytes across, where a figure is a
 * page's worth. Past this the equation is left out of the book, not read.
 */
const MAX_TEXT_PICTURES = 1500
/** The most ruling lines kept from one page. A table has dozens; a plotted map has thousands. */
const MAX_RULES = 400

/**
 * A scan is known by its first pages: an image across each of them. Reading
 * a page's drawing decodes its images, which for a scan is the whole page
 * and most of the time the book takes to open, to find pictures that are
 * not there. After this many pages, nearly all of them so, it is not read.
 */
const SCAN_SAMPLE = 12

/** A picture to cut from a page: which page, and where on it, in the page's displayed space. */
export type FigureCut = { page: number; box: Box; /** An equation or a table: cut on a clear ground, as ink. */ kind?: PictureKind }

export type Pdf = {
  numPages: number
  getPage: (n: number) => Promise<PdfPage>
  getOutline: () => Promise<OutlineNode[] | null>
  getDestination: (name: string) => Promise<unknown[] | null>
  getPageIndex: (ref: unknown) => Promise<number>
  getPageLabels?: () => Promise<string[] | null>
  getMetadata: () => Promise<{ info?: Record<string, unknown>; metadata?: { get?: (k: string) => unknown } | null }>
}
type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number; transform: number[] }
  getTextContent: () => Promise<{ items: TextItem[]; styles?: Record<string, { fontFamily?: string } | undefined> }>
  getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>
  /** Fonts by the id text items name them with; filled once the page's operator list is read. */
  commonObjs: { has: (id: string) => boolean; get: (id: string) => { name?: string } | null }
  getAnnotations: () => Promise<{ subtype?: string; rect?: number[]; url?: string }[]>
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; background?: string }) => { promise: Promise<void> }
}
type OutlineNode = { title?: string; dest?: unknown; items?: OutlineNode[] }

async function loadPdfJs(): Promise<{
  getDocument: (o: object) => { promise: Promise<Pdf>; destroy: () => Promise<void> }
  GlobalWorkerOptions: { workerSrc: string }
  OPS: Record<string, number>
}> {
  const url = `${BASE}pdf.mjs`
  const lib = await import(/* webpackIgnore: true */ /* @vite-ignore */ url)
  lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.mjs`
  return lib
}

/** The outline's entries in the order the PDF lists them, with the page each leads to (null when it leads nowhere). */
async function bookmarks(pdf: Pdf, nodes: OutlineNode[] | null, depth = 0): Promise<Entry[]> {
  const out: Entry[] = []
  for (const node of nodes ?? []) {
    let page: number | null = null
    try {
      let dest = node.dest
      if (typeof dest === 'string') dest = await pdf.getDestination(dest)
      const ref = Array.isArray(dest) ? dest[0] : null
      const index = typeof ref === 'number' ? ref : ref ? await pdf.getPageIndex(ref) : -1
      if (index >= 0 && index < pdf.numPages) page = index + 1
    } catch {
      // An entry that points nowhere keeps its title and no page.
    }
    out.push({ title: node.title ?? '', depth, page })
    out.push(...(await bookmarks(pdf, node.items ?? null, depth + 1)))
  }
  return out
}

const words = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

export async function openPdf(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedBook & { notice: string | null }> {
  const pdfjs = await loadPdfJs()
  let pdf: Pdf
  let task: ReturnType<typeof pdfjs.getDocument>
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: `${BASE}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${BASE}standard_fonts/`,
      isEvalSupported: false,
    })
    pdf = await task.promise
  } catch {
    throw new EpubParseError('This file could not be opened as a PDF.')
  }

  try {
    // Walked exactly as the reader will walk it: parsed from the string it
    // will be served as, so both see the same nodes.
    const read = (html: string) => {
      const holder = document.createElement('div')
      holder.innerHTML = html
      return walkSection(holder as unknown as WEl, { docHref: 'pdf' })
    }
    const { title, author, chapters, notice, figures } = await extractPdf(pdf, pdfjs.OPS, file.name, read, onProgress)
    const cut = figureCutter(pdf)
    const book = await assembleBook({
      title,
      author,
      chapters,
      loadCover: async () => coverOf(pdf),
      loadImage: async (href) => {
        const figure = figures.get(href)
        return figure ? cut(href, figure) : null
      },
    })
    onProgress?.(pdf.numPages + 1, pdf.numPages + 1)
    return { ...book, notice }
  } finally {
    // The loading task owns the worker and the document.
    await task.destroy().catch(() => {})
  }
}

/**
 * The PDF's text as chapters, before a book is made of them. Apart from
 * openPdf so that scripts/pdf-score.mts can run the same extraction under
 * Node, where there is no File and no canvas. `read` is the text walk over
 * a part's markup: the browser's DOM at upload, node-html-parser there.
 */
export async function extractPdf(
  pdf: Pdf,
  OPS: Record<string, number>,
  fileName: string,
  read: (html: string) => { text: string; blocks: Block[] },
  onProgress?: (done: number, total: number) => void,
): Promise<{ title: string; author: string | null; chapters: DraftChapter[]; notice: string | null; figures: Map<string, FigureCut>; pageLabels: string[] }> {
  const meta = await pdf.getMetadata().catch(() => null)
  const title =
    words(meta?.metadata?.get?.('dc:title')) || words(meta?.info?.Title) || fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')
  const author = words(meta?.metadata?.get?.('dc:creator')) || words(meta?.info?.Author) || null

  // Every page's paragraphs, and whether it is a scan.
  const models: PageModel[] = []
  const scanned: { chars: number; hasImage: boolean }[] = []
  const fonts = new Map<string, Style>()
  let drawn = 0
  let backdrops = 0
  for (let n = 1; n <= pdf.numPages; n += 1) {
    try {
      const page = await pdf.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      // The page's drawing: where its pictures are, and (once it is read)
      // its fonts by name, which is where bold and italic are written.
      const unmet = [...new Set(content.items.map((i) => i.fontName ?? ''))].filter((id) => id && !fonts.has(id))
      const sparse = content.items.reduce((sum, i) => sum + (i.str ?? '').trim().length, 0) < 40
      const scan = drawn >= SCAN_SAMPLE && backdrops >= drawn * 0.8
      const operators = !scan || unmet.length > 0 || sparse ? await page.getOperatorList().catch(() => null) : null
      if (unmet.length > 0) {
        for (const id of unmet) {
          let name: string | undefined
          try {
            name = page.commonObjs.has(id) ? page.commonObjs.get(id)?.name : undefined
          } catch {
            name = undefined
          }
          fonts.set(id, styleOfFont(name, content.styles?.[id]?.fontFamily))
        }
      }
      const runs = runsOf(content.items, viewport.transform, fonts)
      await linkRuns(page, viewport, runs)
      const chars = runs.reduce((sum, r) => sum + r.str.trim().length, 0)
      const pictures = operators ? imageBoxes(operators, OPS, viewport.transform, viewport) : null
      // Asked only of a page with next to no text, and answered by an image across the
      // whole page: a page of prose is not a scan whatever it holds, and a photograph
      // set in the page's margins is a picture to show, not a page to leave out.
      const hasImage = chars < 40 && (pictures?.backdrop ?? false)
      if (pictures) {
        drawn += 1
        if (pictures.backdrop) backdrops += 1
      }
      const boxes = pictures && !pictures.backdrop ? figureBoxes(viewport, runs, pictures.boxes, pictures.shapes) : (pictures?.boxes ?? [])
      // Ruling lines are what a table is drawn with. Those inside a chart are its axes and ticks.
      const rules =
        pictures && !pictures.backdrop
          ? pictures.shapes
              .filter((s) => s.thin && Math.max(s.box.x1 - s.box.x0, s.box.y1 - s.box.y0) >= MIN_RULE)
              .filter((s) => !boxes.some((b) => s.box.x0 >= b.x0 - 1 && s.box.x1 <= b.x1 + 1 && s.box.y0 >= b.y0 - 1 && s.box.y1 <= b.y1 + 1))
              .slice(0, MAX_RULES)
              .map((s) => s.box)
          : undefined
      models.push({ width: viewport.width, height: viewport.height, runs, images: boxes, ...(rules ? { rules } : {}) })
      scanned.push({ chars, hasImage })
    } catch {
      models.push({ width: 0, height: 0, runs: [] })
      scanned.push({ chars: 0, hasImage: false })
    }
    onProgress?.(n, pdf.numPages + 1)
  }
  // Furniture is known only by its coming back, so every page is read before any is laid out.
  const pages = withMeaningfulMono(withoutFurniture(models)).map((model) => ({ paragraphs: paragraphsOf(model) }))
  // A ligature the font has no character for is read from the whole book's words.
  mendGlyphs(pages)

  const scans = scanNotice(scanned)
  if (scans.refuse) {
    throw new EpubParseError(
      'This PDF is scanned pages with no text in them, so it cannot be read or narrated. A PDF with real text, or an ebook, will work.',
    )
  }
  const skipped = new Set(scans.scanned)

  // Each picture is given the key its image will be stored under, and
  // remembered by it for the cutting, which wants a canvas and is left to
  // the caller.
  const figures = new Map<string, FigureCut>()
  let kept = 0
  let texts = 0
  pages.forEach((p, i) => {
    if (skipped.has(i + 1)) return
    for (const paragraph of p.paragraphs) {
      const figure = paragraph.figure
      if (!figure) continue
      // Equations and tables shown as pictures have their own allowance.
      if (figure.kind ? texts >= MAX_TEXT_PICTURES : kept >= MAX_FIGURES) continue
      const key = figure.kind ? `pdf-p${i + 1}-t${(texts += 1)}` : `pdf-p${i + 1}-f${(kept += 1)}`
      figure.key = key
      figures.set(key, { page: i + 1, box: figure.box, ...(figure.kind ? { kind: figure.kind } : {}) })
    }
  })

  // Heading levels are the book's, not a page's: its sizes are ranked once.
  const levels = levelsOf(pages.flatMap((p, i) => (skipped.has(i + 1) ? [] : p.paragraphs)))

  // A chapter is a stretch of paragraphs, from one slot to the next: a cut
  // can fall inside a page, at a heading.
  const labels = pageLabelsOf(await pdf.getPageLabels?.().catch(() => null) ?? null, pdf.numPages)
  const firstWords = pages.map((p, i) => (skipped.has(i + 1) ? -1 : p.paragraphs.findIndex((paragraph) => snippetOf(paragraph.text) !== null)))
  const partOf = (from: Slot, to: Slot): Part => {
    const broken = []
    const starts: { key: string; snippet: string | null }[] = []
    for (let n = from.page; n <= Math.min(to.page, pdf.numPages); n += 1) {
      const paragraphs = skipped.has(n) ? [] : pages[n - 1].paragraphs
      const lo = n === from.page ? from.index : 0
      const hi = n === to.page ? to.index : paragraphs.length
      broken.push(...paragraphs.slice(lo, hi))
      // A page starts in the part that holds its first words; a page with
      // none starts where the part's range takes it in.
      const first = firstWords[n - 1]
      const begins = first >= 0 ? first >= lo && first < hi : (n > from.page || from.index === 0) && n < to.page
      if (begins) starts.push({ key: `page-${labels[n - 1]}`, snippet: first >= 0 ? snippetOf(paragraphs[first].text) : null })
    }
    const inner = htmlOf(elementsOf(joinParagraphs(broken), levels))
    if (!inner) return { text: '', blocks: [], targets: [] }
    const html = `<section class="${PART_CLASS}">${inner}</section>`
    const { text, blocks } = read(html)
    return { text, blocks, html, targets: pageTargets(text, starts) }
  }

  const { chapters, pushPart } = chapterCollector()

  // Each paragraph as chapters judge it: its words, and its level if it is a heading.
  const headingOf = (paragraph: (typeof pages)[number]['paragraphs'][number]): Para['level'] => {
    const kind = elementsOf([paragraph], levels)[0]?.kind
    return kind === 'h1' || kind === 'h2' || kind === 'h3' ? kind : null
  }
  const paras: Para[][] = pages.map((p, i) => (skipped.has(i + 1) ? [] : p.paragraphs.map((paragraph) => ({ text: paragraph.text, level: headingOf(paragraph) }))))

  // The outline first, when it can be trusted: it then names its own opening pages.
  const outlined = outlineCuts(await bookmarks(pdf, await pdf.getOutline().catch(() => null)), paras)

  // The pages that are apparatus, judged one at a time (lib/pdf/matter.ts):
  // the outline names chapters, and a run of ten pages names nothing, so
  // neither can say where the copyright page stops or the index starts.
  const kinds = pages.map((p, i) => (skipped.has(i + 1) ? 'sparse' : pageKind(p.paragraphs)))
  // The opening is cut only where there is no outline: an outline names its
  // own opening pages, and its titles are judged by the rules in parse.ts.
  const opening = outlined ? 0 : frontPages(kinds)
  const closing = backPagesFrom(kinds, opening)
  const lastBody = closing - 1
  const closingTitle = (() => {
    const head = pages[closing - 1]?.paragraphs[0]?.text.trim() ?? ''
    return head.length <= 60 && isBackTitle(head) ? head : BACK_MATTER_TITLE
  })()
  const cuts: Cut[] | null = outlined ?? headingCuts(paras, opening + 1, lastBody)
  const last = cuts?.[cuts.length - 1]
  // An outline that already ends in an index needs no second one cut from it.
  const closingCut = closing <= pdf.numPages && !(last && isBackTitle(last.title) && last.at.page >= closing)

  const bodyFrom: Slot = { page: opening + 1, index: 0 }
  const bodyTo: Slot = { page: closingCut ? closing : pdf.numPages + 1, index: 0 }
  // An entry lying wholly inside what was cut away has nothing left to hold.
  const inBody = (cuts ?? []).filter((c) => !before(c.at, bodyFrom) && before(c.at, bodyTo))
  // What stands above the first chapter on its own page (a paper's title
  // and abstract) opens that chapter; whole pages above it are front matter.
  if (inBody.length > 0 && inBody[0].at.page === bodyFrom.page) inBody[0] = { ...inBody[0], at: bodyFrom }

  if (opening > 0) pushPart(null, partOf({ page: 1, index: 0 }, bodyFrom))
  if (inBody.length > 0) {
    if (before(bodyFrom, inBody[0].at)) pushPart(null, partOf(bodyFrom, inBody[0].at))
    inBody.forEach((c, i) => pushPart(c.title, partOf(c.at, inBody[i + 1]?.at ?? bodyTo), c.depth))
  } else if (pdf.numPages <= 15) {
    pushPart(title, partOf(bodyFrom, bodyTo))
  } else {
    for (let from = opening + 1; from <= lastBody; from += PAGES_PER_CHAPTER) {
      const to = Math.min(lastBody, from + PAGES_PER_CHAPTER - 1)
      pushPart(`Pages ${from}–${to}`, partOf({ page: from, index: 0 }, { page: to + 1, index: 0 }))
    }
  }
  if (closingCut) pushPart(closingTitle, partOf({ page: closing, index: 0 }, { page: pdf.numPages + 1, index: 0 }))

  return { title, author, chapters, notice: scans.notice, figures, pageLabels: labels }
}

/**
 * Cuts pictures from the pages they are on. A page is drawn once however
 * many pictures it holds, large enough that a small diagram is still sharp.
 */
function figureCutter(pdf: Pdf): (href: string, figure: FigureCut) => Promise<ParsedBook['images'][number] | null> {
  let drawn: { page: number; scale: number; clear: boolean; canvas: HTMLCanvasElement } | null = null
  return async (href, { page: n, box, kind }) => {
    try {
      const width = box.x1 - box.x0
      const height = box.y1 - box.y0
      // An equation or a table is text: cut on a clear ground and stored as a
      // PNG, so that the reader can set its ink to the page's (a dark theme
      // inverts it) and it stays sharp at any zoom. Figures keep the paper's white.
      const clear = kind !== undefined
      // About 1,200 pixels across, within what a page can sensibly be drawn at.
      const scale = Math.min(3, Math.max(clear ? 2 : 1.5, 1200 / width))
      if (!drawn || drawn.page !== n || drawn.scale !== scale || drawn.clear !== clear) {
        const page = await pdf.getPage(n)
        const viewport = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(viewport.width)
        canvas.height = Math.round(viewport.height)
        const context = canvas.getContext('2d')
        if (!context) return null
        await page.render({ canvasContext: context, viewport, ...(clear ? { background: 'rgba(0,0,0,0)' } : {}) }).promise
        drawn = { page: n, scale, clear, canvas }
      }
      const piece = document.createElement('canvas')
      piece.width = Math.max(1, Math.round(width * scale))
      piece.height = Math.max(1, Math.round(height * scale))
      const context = piece.getContext('2d')
      if (!context) return null
      // A page's paper is white; a picture with clear parts is shown on it.
      if (!clear) {
        context.fillStyle = '#fff'
        context.fillRect(0, 0, piece.width, piece.height)
      }
      context.drawImage(drawn.canvas, Math.round(box.x0 * scale), Math.round(box.y0 * scale), piece.width, piece.height, 0, 0, piece.width, piece.height)
      const blob = await new Promise<Blob | null>((resolve) => (clear ? piece.toBlob(resolve, 'image/png') : piece.toBlob(resolve, 'image/jpeg', 0.85)))
      return blob ? { href, mediaType: clear ? 'image/png' : 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) } : null
    } catch {
      return null
    }
  }
}

/**
 * Puts each web or mail link on the runs it lies over. A link inside the
 * book (a citation, a cross-reference) is left out: it leads to a page, and
 * pages are not yet places the reader can go.
 */
async function linkRuns(page: PdfPage, viewport: { width: number; height: number; transform: number[] }, runs: Run[]): Promise<void> {
  const annotations = await page.getAnnotations().catch(() => [])
  const [a, b, c, d, e, f] = viewport.transform
  for (const link of annotations) {
    if (link.subtype !== 'Link' || !link.url || !link.rect || !/^(https?:\/\/|mailto:)/i.test(link.url)) continue
    const [x1, y1, x2, y2] = link.rect
    const xs = [a * x1 + c * y1 + e, a * x2 + c * y2 + e]
    const ys = [b * x1 + d * y1 + f, b * x2 + d * y2 + f]
    // A link laid over the whole page (a distributor's stamp) is not a link in the text.
    if (Math.abs(xs[1] - xs[0]) * Math.abs(ys[1] - ys[0]) > viewport.width * viewport.height * 0.25) continue
    for (const run of runs) {
      const x = run.x + run.w / 2
      const y = run.y - run.h / 2
      if (x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys)) run.href = link.url
    }
  }
}

/** The first page, drawn small, as the book's cover. */
async function coverOf(pdf: Pdf): Promise<ParsedBook['cover']> {
  try {
    const page = await pdf.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(2, 600 / base.width) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    const context = canvas.getContext('2d')
    if (!context) return null
    await page.render({ canvasContext: context, viewport }).promise
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    return blob ? { href: 'cover.jpg', mediaType: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) } : null
  } catch {
    return null
  }
}
