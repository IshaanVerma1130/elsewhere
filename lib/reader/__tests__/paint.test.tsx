import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mirror, paint, unpaint } from '../paint'

// jsdom has no CSS Custom Highlight API; this is enough of it for paint.ts.
class FakeHighlight extends Set<Range> {
  priority = 0
  constructor(...ranges: Range[]) {
    super(ranges)
  }
}

const registry = () => (globalThis as unknown as { CSS: { highlights: Map<string, FakeHighlight> } }).CSS.highlights
const painted = (name: string) => [...(registry().get(name) ?? [])]

beforeEach(() => {
  Object.assign(globalThis, { CSS: { highlights: new Map() }, Highlight: FakeHighlight })
})
afterEach(() => {
  unpaint('chapter')
  document.body.innerHTML = ''
})

describe('mirror', () => {
  // Regression: the page turn draws a clone of the page over the real one, and a
  // highlight belongs to the nodes it was made over, so the reader's underlines
  // dropped out of the page for the length of every turn.
  it('paints the same words in a clone of the page, and takes them away when the turn lands', () => {
    document.body.innerHTML = '<section><p>One <em>two</em> three</p><p>four five</p></section>'
    const real = document.querySelector('section')!
    const copy = real.cloneNode(true) as HTMLElement
    document.body.append(copy)

    const range = document.createRange()
    range.setStart(real.querySelector('em')!.firstChild!, 1)
    range.setEnd(real.lastElementChild!.firstChild!, 4)
    paint('rule-yellow', 'chapter', [range])

    const release = mirror(real, copy)
    const inCopy = painted('rule-yellow').filter((r) => copy.contains(r.commonAncestorContainer))
    expect(inCopy.map(String)).toEqual([String(range)])
    expect(painted('rule-yellow')).toHaveLength(2)

    release()
    expect(painted('rule-yellow')).toEqual([range])
  })
})
