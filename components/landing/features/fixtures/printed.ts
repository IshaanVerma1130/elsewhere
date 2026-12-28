import type { ReaderBlock, ReaderChapter, ReaderChunk } from '@/components/reader/ReaderPane'

/**
 * A page of a book that keeps what the printed page had: a footnote, a
 * formula and a table. Fed to the real ReaderPane, so the footnote opens
 * through BookNote, the formula is drawn by MathView from MathML, and the
 * table is TableBlock.
 *
 * The proposition is Euclid's Elements, Book I, Proposition 47, in Sir
 * Thomas Heath's 1908 English translation (public domain). The footnote's
 * wording and the table of whole-number triangles are written for this
 * demo, not quoted from the book.
 */

const TITLE = 'Book I, Proposition 47'
const THEOREM =
  'In right-angled triangles the square on the side subtending the right angle is equal to the squares on the sides containing the right angle.'
const LEAD = 'Written as an equation, with a and b the sides about the right angle and c the side opposite it:'
// The formula's words: kept in the text (hidden from sight) so every offset
// into the page still lands where it did.
const FORMULA_WORDS = 'a squared plus b squared equals c squared'
const TABLE_LEAD = 'Three right triangles with whole-number sides that satisfy it:'
const TABLE_WORDS = 'Right triangles: a, b, c.'

const MATHML =
  '<math display="block"><mrow><msup><mi>a</mi><mn>2</mn></msup><mo>+</mo><msup><mi>b</mi><mn>2</mn></msup><mo>=</mo><msup><mi>c</mi><mn>2</mn></msup></mrow></math>'

const NOTE = 'The proposition the Greeks credited to Pythagoras, and the one the whole of Book I builds toward.'

const parts = [TITLE, THEOREM, LEAD, FORMULA_WORDS, TABLE_LEAD, TABLE_WORDS]
const starts: number[] = []
let text = ''
for (const p of parts) {
  if (text) text += '\n\n'
  starts.push(text.length)
  text += p
}
const at = (i: number) => ({ start: starts[i], end: starts[i] + parts[i].length })

/**
 * Ids and indexes of this page's own. ReaderPane writes `chapter-<index>`
 * and `chunk-<index>` into the DOM, and the hero's sample starts at 0: with
 * index 0 the landing carried `chapter-0` and `chunk-0` twice, and anything
 * finding a passage by id found whichever came first. The same convention
 * as HighlightsNotes' PREFIX and INDEX_FROM, in a range of its own.
 */
const PREFIX = 'landing-printed-'
const INDEX_FROM = 9100

export const PRINTED_CHAPTER: ReaderChapter = { id: `${PREFIX}p0`, index: INDEX_FROM, title: TITLE, depth: 0 }

/** The whole page as one chunk, sentences cut at full stops and colons. */
export const PRINTED_CHUNKS: ReaderChunk[] = [
  {
    id: `${PREFIX}p0-0`,
    chapterId: PRINTED_CHAPTER.id,
    index: INDEX_FROM,
    rawText: text,
    charStart: 0,
    charEnd: text.length,
    sentenceOffsets: parts.map((p, i) => ({ start: starts[i], end: starts[i] + p.length })),
  },
]

export const PRINTED_BLOCKS: ReaderBlock[] = [
  { kind: 'h2', ...at(0), marks: [] },
  // Notes and formulas are offsets into their own block, not the chapter.
  // The marker follows "right angle" at the end of the sentence.
  { kind: 'p', ...at(1), marks: [], notes: [{ at: THEOREM.length, label: '1', text: NOTE }] },
  { kind: 'p', ...at(2), marks: [] },
  { kind: 'p', ...at(3), marks: [], maths: [{ start: 0, end: FORMULA_WORDS.length, mathml: MATHML }] },
  { kind: 'p', ...at(4), marks: [] },
  {
    kind: 'table',
    ...at(5),
    marks: [],
    table: {
      caption: 'Right triangles with whole-number sides',
      rows: [
        { cells: [{ text: 'a', header: true }, { text: 'b', header: true }, { text: 'c', header: true }, { text: 'a² + b² = c²', header: true }] },
        { cells: [{ text: '3' }, { text: '4' }, { text: '5' }, { text: '9 + 16 = 25' }] },
        { cells: [{ text: '5' }, { text: '12' }, { text: '13' }, { text: '25 + 144 = 169' }] },
        { cells: [{ text: '8' }, { text: '15' }, { text: '17' }, { text: '64 + 225 = 289' }] },
      ],
    },
  },
]
