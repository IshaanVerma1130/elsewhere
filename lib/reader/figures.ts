import type { LaidOutBlock } from './layout'

/**
 * Captions, the pictures they belong to, and the places the text points at
 * them.
 *
 * Books converted from a print layout put a picture where the PAGE had room
 * for it - often the top of the next page - and its caption where the text
 * flow happened to be when the typesetter set it. Read in order, "Fig 4.11
 * Narrow Spread Candle, Low Volume" arrived a paragraph below its own
 * picture, reading as a stray line of prose. The book's structure cannot be
 * re-extracted (the EPUB is not kept after ingest), so the pairing is made
 * here, at layout, from what the blocks already say.
 */

/** A caption's lead: "Fig 4.11", "Figure 3", "Fig. 2-1". */
const CAPTION_LEAD = /^(fig(?:ure)?\.?)\s*(\d+(?:[.\-–]\d+)*)/i

/** Every figure the prose names: "Fig 4.11", "figure 3", "Figs. 2-1". */
const REFERENCE = /\bfig(?:ure)?s?\.?\s*(\d+(?:[.\-–]\d+)*)/gi

/** Past this, a paragraph that opens with a label is prose about the figure. */
const MAX_CAPTION_CHARS = 160

/** How far a caption may sit from its picture before they are not a pair. */
const MAX_REACH = 8

/** One label however the book hyphenates it: "4-11" and "4.11" are the same figure. */
export function normalizeLabel(label: string): string {
  return label.replace(/[\-–]/g, '.')
}

/**
 * A block's text, from its pieces.
 *
 * Pieces are laid at their offsets rather than simply joined: a block
 * crossing a chunk boundary can lose the space between the two, and a mark's
 * offsets are measured against the block, not against the join.
 */
export function blockText(item: LaidOutBlock): string {
  let text = ''
  for (const piece of item.pieces) {
    if (piece.offsetInBlock > text.length) text = text.padEnd(piece.offsetInBlock, ' ')
    text = text.slice(0, piece.offsetInBlock) + piece.text + text.slice(piece.offsetInBlock + piece.text.length)
  }
  return text
}

/**
 * The figure label this block captions, or null when it is prose.
 *
 * Two shapes pass. A label set in bold or italic is the typesetter saying
 * "caption" - the bold "Fig 4.11" in the book this was built for. Failing
 * that, a short line whose words after the label start with a capital,
 * which is a title: "Figure 3 Wide Spread Candle". "Fig 4.11 is an example
 * of..." opens the same way and is prose, and it is exactly the paragraph
 * that should LINK to the figure rather than be moved under it.
 */
export function captionLabel(item: LaidOutBlock): string | null {
  return captionLabelOf(item.block.kind, blockText(item), item.block.marks)
}

/**
 * The same test over a block's own text - for ingest, which has the
 * chapter's text and its blocks but nothing laid out. One test in both
 * places, or the reader would set a line under a picture that the
 * narrator had already been told was prose.
 */
export function captionLabelOf(
  kind: string,
  raw: string,
  marks: { start: number; end: number }[],
): string | null {
  if (kind !== 'p') return null
  const text = raw.trim()
  const lead = CAPTION_LEAD.exec(text)
  if (!lead) return null

  const emphasised = marks.some((m) => m.start <= 0 && m.end >= lead[0].length)
  const rest = text.slice(lead[0].length).replace(/^[\s:.\-–—]+/, '')
  const titled = text.length <= MAX_CAPTION_CHARS && /^[A-Z("'“]/.test(rest)
  return emphasised || titled ? normalizeLabel(lead[2]) : null
}

/**
 * A break no caption reaches across. Not a minor heading: the print layout
 * as readily put a picture above the subhead of the section it illustrates
 * ("The Buying Climax", then its caption), and stopping there left four of
 * one book's captions stranded.
 */
const isBreak = (item: LaidOutBlock) => item.block.kind === 'h1' || item.block.kind === 'h2'

/** A picture that will actually render - one the book never shipped cannot hold a caption. */
const isPicture = (item: LaidOutBlock) => item.block.kind === 'figure' && Boolean(item.block.imageId)

export type CaptionPairing = {
  /** Picture -> the caption to set under it. */
  captionOf: Map<LaidOutBlock, LaidOutBlock>
  /** Captions that moved to a picture, so they are not also set where they stood. */
  captions: Set<LaidOutBlock>
  /** Picture -> its label, for the prose that points at it. */
  labelOf: Map<LaidOutBlock, string>
}

/**
 * Each caption, matched to the picture it belongs to.
 *
 * The picture right beside it wins, on either side. Failing that, the
 * nearest unclaimed picture before it - the print layout moved the picture
 * UP to where a page began, never down - and then the nearest after. Never
 * across a chapter or section head: a caption there is not about the last
 * section's picture, however close it is.
 */
export function pairCaptions(laid: LaidOutBlock[]): CaptionPairing {
  const captionOf = new Map<LaidOutBlock, LaidOutBlock>()
  const captions = new Set<LaidOutBlock>()
  const labelOf = new Map<LaidOutBlock, string>()
  const free = (i: number) => i >= 0 && i < laid.length && isPicture(laid[i]) && !captionOf.has(laid[i])

  const search = (from: number, step: 1 | -1): number => {
    for (let j = from + step, n = 0; j >= 0 && j < laid.length && n < MAX_REACH; j += step, n += 1) {
      if (isBreak(laid[j])) return -1
      if (free(j)) return j
    }
    return -1
  }

  laid.forEach((item, i) => {
    const label = captionLabel(item)
    if (!label) return
    let at = free(i - 1) ? i - 1 : free(i + 1) ? i + 1 : search(i, -1)
    if (at < 0) at = search(i, 1)
    if (at < 0) return
    captionOf.set(laid[at], item)
    captions.add(item)
    labelOf.set(laid[at], label)
  })
  return { captionOf, captions, labelOf }
}

/** A stretch of prose that names a figure, as offsets into its block. */
export type FigureReference = { start: number; end: number; label: string }

/** Every "Fig 4.11" in a block of prose, whether or not the figure exists. */
export function figureReferences(item: LaidOutBlock): FigureReference[] {
  if (item.block.kind === 'figure' || item.block.kind === 'hr') return []
  const text = blockText(item)
  const out: FigureReference[] = []
  for (const match of text.matchAll(REFERENCE)) {
    out.push({ start: match.index, end: match.index + match[0].length, label: normalizeLabel(match[1]) })
  }
  return out
}
