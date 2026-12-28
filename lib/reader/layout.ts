export type LayoutBlockKind =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'p'
  | 'li'
  | 'blockquote'
  | 'hr'
  | 'figure'
  | 'code'
  | 'table'

export type LayoutMark = { start: number; end: number; kind: 'em' | 'strong' | 'code' | 'sup' | 'sub' | 'smallcaps' | 'underline' | 'strike' | 'small' | 'br' }

export type LayoutBlock = {
  kind: LayoutBlockKind
  start: number
  end: number
  marks: LayoutMark[]
  ordered?: boolean
  imageId?: string | null
  code?: string
  lang?: string
  align?: 'center' | 'right'
  table?: import('@/lib/db/schema').TableData
  boxed?: boolean
  indent?: boolean
  term?: boolean
  maths?: import('@/lib/db/schema').MathRange[]
  notes?: import('@/lib/db/schema').NoteRange[]
  links?: import('@/lib/db/schema').LinkRange[]
  endMark?: string
}

export type LayoutChunk = {
  id: string
  index: number
  rawText: string
  charStart: number
  charEnd: number
  sentenceOffsets?: { start: number; end: number }[]
}

/** One chunk's contribution to one block. */
export type Piece = {
  chunkId: string
  chunkIndex: number
  text: string
  /** Where this piece begins inside its chunk, for mapping sentence offsets. */
  offsetInChunk: number
  /** Where it begins inside its block, for mapping inline marks. */
  offsetInBlock: number
}

export type LaidOutBlock = { block: LayoutBlock; pieces: Piece[] }

/**
 * Lines a chapter's blocks up against its chunks.
 *
 * The two describe the same text from different directions and neither
 * contains the other: a block is what the BOOK said this run of characters
 * is (a heading, a list item), a chunk is what the NARRATOR speaks in one
 * breath. A long paragraph is several chunks; a run of short list items is
 * one chunk covering several blocks.
 *
 * So rendering is an intersection. Every block gets the slices of text that
 * fall inside it, each still knowing which chunk it came from - which is what
 * keeps the narration highlight working through markup that the highlight
 * knows nothing about.
 *
 * Chunk text is sliced rather than the chapter's, because the chapter's full
 * text is not sent to the browser: the chunks already carry it, and shipping
 * it twice would double the page for a book of half a million characters.
 */
export function layoutChapter(blocks: LayoutBlock[], chunks: LayoutChunk[]): LaidOutBlock[] {
  const ordered = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end)

  return ordered.map((block) => {
    // A rule or a picture has no text, so it has no pieces - it is a block
    // that exists purely as a position.
    if (block.end <= block.start) return { block, pieces: [] }

    const pieces: Piece[] = []
    for (const chunk of chunks) {
      const from = Math.max(block.start, chunk.charStart)
      const to = Math.min(block.end, chunk.charEnd)
      if (to <= from) continue

      const offsetInChunk = from - chunk.charStart
      const text = chunk.rawText.slice(offsetInChunk, to - chunk.charStart)
      if (!text) continue

      pieces.push({
        chunkId: chunk.id,
        chunkIndex: chunk.index,
        text,
        offsetInChunk,
        offsetInBlock: from - block.start,
      })
    }
    return { block, pieces }
  })
}

/**
 * Text that no block claims.
 *
 * A book whose structure was never extracted - anything ingested before
 * blocks existed - has no blocks at all, and rendering only what blocks cover
 * would show a blank page. This reports the chunks left over so the caller
 * can fall back to plain paragraphs for them rather than dropping the text.
 */
export function unclaimedChunks(blocks: LayoutBlock[], chunks: LayoutChunk[]): LayoutChunk[] {
  if (blocks.length === 0) return chunks
  return chunks.filter(
    (chunk) =>
      !blocks.some(
        (block) =>
          block.end > block.start &&
          Math.min(block.end, chunk.charEnd) > Math.max(block.start, chunk.charStart),
      ),
  )
}

/**
 * Unclaimed chunks, each as a paragraph of its own.
 *
 * The fallback for a structureless book used to be a second render path
 * in the pane, and every feature the laid-out path grew had to be built
 * again there: the narration halo, then the reader's marks, then the bar
 * you click to listen from a passage - which was missed, so those books
 * had no way to play from a passage at all. Synthesising a block per
 * orphan leaves one path, so there is nothing left to forget.
 *
 * Each chunk becomes its OWN block rather than being intersected with
 * the real ones, because a book old enough to have no structure usually
 * has no character offsets either: every chunk then reports charStart 0,
 * and laying them out against each other would pour every chunk's text
 * into every other chunk's paragraph.
 */
export function orphanBlocks(blocks: LayoutBlock[], chunks: LayoutChunk[]): LaidOutBlock[] {
  return unclaimedChunks(blocks, chunks).map((chunk): LaidOutBlock => ({
    block: { kind: 'p', start: chunk.charStart, end: chunk.charEnd, marks: [] },
    pieces: [
      {
        chunkId: chunk.id,
        chunkIndex: chunk.index,
        text: chunk.rawText,
        offsetInChunk: 0,
        offsetInBlock: 0,
      },
    ],
  }))
}

/**
 * Splits a piece of text into runs, each carrying the marks covering it.
 *
 * Overlapping marks are why this is not simply nested elements: `<b>` and
 * `<i>` in an EPUB routinely cross rather than nest, and reconstructing a
 * tree from crossing ranges is a much harder problem than colouring each
 * character with the set of marks over it.
 *
 * Generic over the kind so the narration highlight can be fed through the
 * same machinery as emphasis - it is one more range over the same text, and
 * intersecting it separately would mean doing this twice.
 */
export function markRuns<K extends string>(
  text: string,
  marks: { start: number; end: number; kind: K }[],
  offsetInBlock: number,
): { text: string; kinds: Set<K> }[] {
  if (marks.length === 0 || !text) return [{ text, kinds: new Set() }]

  const end = offsetInBlock + text.length
  const relevant = marks.filter((m) => m.end > offsetInBlock && m.start < end)
  if (relevant.length === 0) return [{ text, kinds: new Set() }]

  // Every mark edge inside this piece becomes a cut, so each resulting run
  // has one unchanging set of marks over it.
  const cuts = new Set<number>([0, text.length])
  for (const mark of relevant) {
    cuts.add(Math.max(0, Math.min(mark.start - offsetInBlock, text.length)))
    cuts.add(Math.max(0, Math.min(mark.end - offsetInBlock, text.length)))
  }

  const points = [...cuts].sort((a, b) => a - b)
  const runs: { text: string; kinds: Set<K> }[] = []
  for (let i = 0; i < points.length - 1; i += 1) {
    const from = points[i]
    const to = points[i + 1]
    if (to <= from) continue
    const at = offsetInBlock + from
    const kinds = new Set<K>(
      relevant.filter((m) => m.start <= at && m.end > at).map((m) => m.kind),
    )
    runs.push({ text: text.slice(from, to), kinds })
  }
  return runs
}
