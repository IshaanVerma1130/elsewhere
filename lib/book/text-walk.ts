import { htmlToText, type Block, type BlockKind, type MarkKind, type WEl, type WNode } from '@/lib/epub/html-to-text'
import { cleanupTextWithMap } from '@/lib/text/cleanup'

/**
 * The one definition of where a character offset sits in a book section.
 *
 * At upload, each part of a chapter is walked here and its text feeds the
 * unchanged prepareChapter -> chunkText pipeline. In the reader, the very
 * same walk runs over the nodes on screen, so a chunk's or a mark's offsets
 * resolve to a DOM Range over the book's own markup - nothing in it is
 * wrapped or rewritten to make that possible.
 *
 * The walk is htmlToText (lib/epub/html-to-text.ts), which reads either
 * the browser's DOM or node-html-parser's; the chapter's stored text is
 * that walk's text after cleanupText, exactly as for every book before
 * this. TextIndex carries both maps, walk to cleaned and back.
 */

export type WalkOptions = {
  headingClasses?: Map<string, BlockKind>
  markClasses?: Map<string, MarkKind>
  alignClasses?: Map<string, 'center' | 'right' | 'start'>
  docHref?: string
}

/** A section's text, structure and anchors, before cleanup: what parse.ts assembles chapters from. */
export function walkSection(
  root: WEl,
  opts: WalkOptions = {},
): { text: string; blocks: Block[]; anchors: Record<string, number> } {
  const { text, blocks, anchors } = htmlToText(root, opts)
  return { text, blocks, anchors }
}

export type TextIndex = {
  /** The chapter's text as stored: the walk, cleaned. */
  text: string
  /** A DOM Range over [start, end) of `text`, or null when no node holds any of it. */
  rangeFor: (start: number, end: number) => Range | null
  /** The offset in `text` of a point in the DOM (a caret, a selection end), or null outside the text. */
  offsetAt: (node: Node, offset: number) => number | null
}

/**
 * Indexes a rendered chapter: its text, and the way between offsets and
 * nodes. `root` is the element the chapter's stored HTML was set into.
 */
export function indexChapter(root: Element): TextIndex {
  const walked = htmlToText(root as unknown as WEl, { trackSources: true })
  const sources = walked.sources ?? { nodes: [], offsets: [] }
  const { text, map } = cleanupTextWithMap(walked.text)

  // Cleaned offset -> walk offset: the first walk character that landed on
  // it, preferring one that is the same character (a deleted citation maps
  // onto the space after it, and a range should start at the space).
  const toRaw = new Int32Array(text.length + 1).fill(-1)
  for (let r = 0; r < walked.text.length; r += 1) {
    const c = map[r]
    if (c >= text.length) continue
    if (toRaw[c] < 0 || (walked.text[toRaw[c]] !== text[c] && walked.text[r] === text[c])) toRaw[c] = r
  }
  toRaw[text.length] = walked.text.length

  // Text node -> where its characters sit in the walk, for offsetAt.
  const byNode = new Map<WNode, { at: number; offset: number }[]>()
  for (let r = 0; r < sources.nodes.length; r += 1) {
    const node = sources.nodes[r]
    if (!node || sources.offsets[r] < 0) continue
    let list = byNode.get(node)
    if (!list) byNode.set(node, (list = []))
    list.push({ at: r, offset: sources.offsets[r] })
  }

  const boundary = (r: number, end: boolean): { node: Node; offset: number } | { around: Node } | null => {
    const node = sources.nodes[r] as unknown as Node | null
    if (!node) return null
    const o = sources.offsets[r]
    return o < 0 ? { around: node } : { node, offset: end ? o + 1 : o }
  }

  return {
    text,
    rangeFor(start, end) {
      const from = Math.max(0, start)
      const to = Math.min(text.length, end)
      if (to <= from) return null
      let first: ReturnType<typeof boundary> = null
      for (let c = from; c < to && !first; c += 1) if (toRaw[c] >= 0) first = boundary(toRaw[c], false)
      let last: ReturnType<typeof boundary> = null
      for (let c = to - 1; c >= from && !last; c -= 1) if (toRaw[c] >= 0) last = boundary(toRaw[c], true)
      if (!first || !last) return null
      const range = root.ownerDocument.createRange()
      if ('around' in first) range.setStartBefore(first.around)
      else range.setStart(first.node, first.offset)
      if ('around' in last) range.setEndAfter(last.around)
      else range.setEnd(last.node, last.offset)
      return range
    },
    offsetAt(node, offset) {
      const list = byNode.get(node as unknown as WNode)
      if (!list || list.length === 0) {
        // An element (a formula, a table) the walk read as a whole.
        const r = sources.nodes.indexOf(node as unknown as WNode)
        return r < 0 ? null : map[r]
      }
      // The walk character at or before this point in the node (collapsed
      // whitespace has no character of its own, so it answers the one before).
      let best = list[0]
      for (const entry of list) if (entry.offset <= offset) best = entry
      return map[best.at]
    },
  }
}
