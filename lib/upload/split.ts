import type { ParsedChapter } from '@/lib/epub/parse'

/**
 * The server refuses a chapter with more blocks than this
 * (MAX_CHAPTER_BLOCKS in lib/api/validation.ts). Kept a margin under it.
 */
const MAX_PART_BLOCKS = 4500

const encoder = new TextEncoder()
const byteLength = (text: string) => encoder.encode(text).length

type Span = { start: number; end: number }

/** The runs of a chapter that can be cut between: its blocks, or its lines when it has none. */
function unitsOf(chapter: ParsedChapter): Span[] {
  if (chapter.blocks.length > 0) return chapter.blocks.map((b) => ({ start: b.start, end: b.end }))
  return [...chapter.text.matchAll(/[^\n]+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
}

type Part = { chapter: ParsedChapter; from: number }

function partsOf(chapter: ParsedChapter, maxPartBytes: number): Part[] | null {
  const units = unitsOf(chapter)
  if (units.length === 0) return null

  const groups: [number, number][] = []
  let first = 0
  let bytes = 0
  for (const [i, unit] of units.entries()) {
    const size = byteLength(chapter.text.slice(unit.start, unit.end)) + 2
    if (i > first && (bytes + size > maxPartBytes || i - first >= MAX_PART_BLOCKS)) {
      groups.push([first, i - 1])
      first = i
      bytes = 0
    }
    bytes += size
  }
  groups.push([first, units.length - 1])

  return groups.map(([a, b], n) => {
    const from = units[a].start
    const { html: _dropped, ...rest } = chapter
    return {
      from,
      chapter: {
        ...rest,
        title: n === 0 ? chapter.title : `${chapter.title} (part ${n + 1})`,
        // Front matter is judged by its title, and a title like "List of
        // abbreviations" over megabytes of text means the book's own text
        // sits under it, not a preface. Left as front it is hidden from the
        // reader and never narrated.
        matter: chapter.matter === 'front' ? 'body' : chapter.matter,
        text: chapter.text.slice(from, units[b].end),
        blocks: chapter.blocks.slice(a, b + 1).map((block) => ({
          ...block,
          start: block.start - from,
          end: block.end - from,
        })),
      },
    }
  })
}

/**
 * Cuts a chapter too big for one request into consecutive chapters, so the
 * book can still be added.
 *
 * A chapter is stored whole, and a dictionary or a collected works can be
 * one file of several megabytes. Cut at block boundaries, the parts read
 * straight through in the contents and the reader; the book's own links
 * (which name a chapter number and a place in it) are pointed at the part
 * that now holds that place. A book with no oversize chapter is returned
 * untouched, so only the books that could not upload before are changed.
 *
 * Deterministic, which a resumed upload relies on: the same file always
 * yields the same parts under the same numbers.
 */
export function splitOversizedChapters(
  chapters: ParsedChapter[],
  maxBytes: number,
): ParsedChapter[] {
  const oversize = (c: ParsedChapter) => byteLength(c.text) > maxBytes || c.blocks.length > MAX_PART_BLOCKS + 500
  if (!chapters.some(oversize)) return chapters

  // Parts are sized to half a request, which leaves room for the blocks'
  // own JSON: a request counts that, and the batch limit counts only text.
  const maxPartBytes = Math.max(1, Math.floor(maxBytes / 2))
  const made = chapters.map((chapter) => (oversize(chapter) ? partsOf(chapter, maxPartBytes) : null))

  let next = 0
  const newIndexes = chapters.map((_, i) => {
    const first = next
    next += made[i]?.length ?? 1
    return first
  })

  const where = (oldIndex: number, at: number | undefined) => {
    const i = chapters.findIndex((c) => c.index === oldIndex)
    if (i === -1) return null
    const parts = made[i]
    if (!parts || at === undefined) return { chapter: newIndexes[i], at }
    let n = 0
    while (n + 1 < parts.length && parts[n + 1].from <= at) n++
    return { chapter: newIndexes[i] + n, at: Math.max(0, at - parts[n].from) }
  }

  const retarget = (chapter: ParsedChapter, index: number): ParsedChapter => ({
    ...chapter,
    index,
    blocks: chapter.blocks.map((block) =>
      block.links
        ? {
            ...block,
            links: block.links.map((link) => {
              if (link.chapter === undefined) return link
              const to = where(link.chapter, link.at)
              return to ? { ...link, chapter: to.chapter, at: to.at } : link
            }),
          }
        : block,
    ),
  })

  return chapters.flatMap((chapter, i) =>
    (made[i] ?? [{ chapter, from: 0 }]).map((part, n) => retarget(part.chapter, newIndexes[i] + n)),
  )
}
