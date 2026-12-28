/**
 * The words a spread opens with, found by where they sit.
 *
 * A spread is a number, and a number means nothing once the text reflows: a
 * new type size, a font that arrives late, a picture that loads. Keeping the
 * words instead lets the layout change underneath without the reader's page
 * moving, whatever the layout becomes.
 *
 * Columns run in reading order, so a character's spread is monotone along
 * the chapter and a binary search finds the first one that reaches it.
 */
function spreadOfChar(sec: Element, node: Text, i: number, stride: number): number {
  const r = document.createRange()
  r.setStart(node, i)
  r.setEnd(node, Math.min(i + 1, node.length))
  const rect = r.getClientRects()[0] ?? r.getBoundingClientRect()
  return Math.floor((rect.left + 1 - sec.getBoundingClientRect().left) / stride)
}

/**
 * A Range over the first letter of the first word whose character satisfies `reached`,
 * which must be monotone along the chapter: false up to some point, true
 * from there on. Null for a chapter with no text.
 */
function firstWord(sec: Element, reached: (node: Text, i: number) => boolean): Range | null {
  const nodes: Text[] = []
  const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT)
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    if (t.data.trim()) nodes.push(t)
  }
  if (nodes.length === 0) return null

  // The first passage whose last character has reached the spread.
  let lo = 0
  let hi = nodes.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const last = nodes[mid]
    if (reached(last, last.length - 1)) hi = mid
    else lo = mid + 1
  }
  const node = nodes[lo]

  // Within it, the first character on the spread; a passage that begins on
  // the spread before and runs onto this one is entered part-way.
  let a = 0
  let b = node.length - 1
  while (a < b) {
    const mid = (a + b) >> 1
    if (reached(node, mid)) b = mid
    else a = mid + 1
  }
  // A space at the end of a line is measured at the start of the next
  // column, so it can be the first character to "reach" the spread while
  // the word before it is still on the one behind. Past it, onto the word.
  const text = node.data
  while (a < node.length - 1 && /\s/.test(text[a])) a++
  const range = document.createRange()
  range.setStart(node, a)
  // The word's first letter, not a caret: a collapsed Range has no box to
  // measure, and the views place a word by measuring it.
  range.setEnd(node, Math.min(a + 1, node.length))
  return range
}

/** The first word showing on spread `spread` of a chapter laid out in columns. */
export function wordAtSpread(sec: Element, spread: number, stride: number): Range | null {
  return firstWord(sec, (node, i) => spreadOfChar(sec, node, i, stride) >= spread)
}

/** The first word whose line ends below `top`: what Scroll shows at the top of its reading area. */
export function wordAtLine(sec: Element, top: number): Range | null {
  return firstWord(sec, (node, i) => {
    const r = document.createRange()
    r.setStart(node, i)
    r.setEnd(node, Math.min(i + 1, node.length))
    return (r.getClientRects()[0] ?? r.getBoundingClientRect()).bottom > top
  })
}
