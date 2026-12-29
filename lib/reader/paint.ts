/**
 * Painting over the book's own markup, through the CSS Custom Highlight API.
 *
 * A highlight restyles a stretch of text without touching the DOM, which
 * is the only way to light a sentence in a book's markup: wrapping it in a
 * span would rewrite the book and could reflow it (the Read Plane Never
 * Moves Rule). Each name is one registered Highlight; several chapters can
 * paint into the same name, so ranges are kept per owner and the Highlight
 * is rebuilt from all of them. globals.css styles each name.
 *
 * Where the API does not exist nothing is painted and the book still reads.
 */

const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'

const owners = new Map<string, Map<string, Range[]>>()

/** Sets `owner`'s ranges under `name` (an empty list clears them). */
export function paint(name: string, owner: string, ranges: Range[]): void {
  if (!supported()) return
  let byOwner = owners.get(name)
  if (!byOwner) owners.set(name, (byOwner = new Map()))
  if (ranges.length === 0) byOwner.delete(owner)
  else byOwner.set(owner, ranges)
  const all = [...byOwner.values()].flat()
  if (all.length === 0) CSS.highlights.delete(name)
  else {
    const highlight = new Highlight(...all)
    // Later names win where two overlap: the narrated line over its halo,
    // a mark over the narration.
    highlight.priority = PRIORITY[name.split('-')[0]] ?? 0
    CSS.highlights.set(name, highlight)
  }
}

/** Where `node` sits under `root`, as child indices from the top. */
function pathTo(node: Node, root: Node): number[] | null {
  const path: number[] = []
  for (let n: Node | null = node; n !== root; n = n.parentNode) {
    if (!n?.parentNode) return null
    path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n))
  }
  return path
}

let mirrors = 0

/**
 * Paints a clone of `source` as `source` is painted. A highlight belongs to
 * the nodes it was made over, so a copy of the page (the page turn draws
 * one, and the real page is covered while it runs) shows none of the
 * reader's marks or the narration's halo: the underlines would drop away
 * for the length of the turn and come back as it lands. Returns what takes
 * the copy's paint away again.
 */
export function mirror(source: Element, copy: Element): () => void {
  if (!supported()) return () => {}
  const owner = `mirror-${++mirrors}`
  const painted: string[] = []
  for (const [name, byOwner] of [...owners]) {
    const twins: Range[] = []
    for (const range of [...byOwner.values()].flat()) {
      if (!source.contains(range.commonAncestorContainer)) continue
      const a = pathTo(range.startContainer, source)
      const b = pathTo(range.endContainer, source)
      if (!a || !b) continue
      const at = (path: number[]) => path.reduce<Node | null>((n, i) => n?.childNodes[i] ?? null, copy)
      const start = at(a)
      const end = at(b)
      if (!start || !end) continue
      const twin = document.createRange()
      twin.setStart(start, range.startOffset)
      twin.setEnd(end, range.endOffset)
      twins.push(twin)
    }
    if (twins.length === 0) continue
    paint(name, owner, twins)
    painted.push(name)
  }
  return () => painted.forEach((name) => paint(name, owner, []))
}

/** Clears everything `owner` painted, under every name. */
export function unpaint(owner: string): void {
  for (const name of owners.keys()) paint(name, owner, [])
}

const PRIORITY: Record<string, number> = { halo: 1, narration: 2, mark: 3, rule: 4, search: 5 }

/**
 * The spoken word's underline (hooks/useWordHighlight.ts), over everything.
 * It sits inside the narrated sentence, and Safari lets the highest-priority
 * highlight over a stretch of text decide its decoration outright: at the
 * default 0 the word's underline lost to the sentence's and never showed.
 */
export const WORD_PRIORITY = 6

export const MARK_COLOURS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
