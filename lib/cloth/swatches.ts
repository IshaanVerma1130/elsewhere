/**
 * Book cloth: the colour each book is bound in.
 *
 * A book's cloth dresses it wherever it appears - its cover and spine on the
 * shelf, its store page, its player, the ribbon that keeps its place. It
 * is one of these twelve, never a raw colour lifted off the cover: a
 * cover's own colour is whatever its designer chose, and the text set on
 * the cloth has to stay readable on every one.
 *
 * Each cloth has two tones. `deep` is the bound cloth itself, used on the
 * light grounds with `onDeep` text; `bright` is the same cloth under a
 * lamp, used on the dark grounds - a deep navy is invisible against black,
 * which is where Night and Lamplight put it. Contrast is measured, not
 * assumed: app/__tests__/cloth.test.ts holds every pair.
 *
 * Stored on the book as the id (books.cloth), never as a colour, so the
 * tones can be re-tuned without touching a row.
 */
export const CLOTHS = {
  oxblood: { name: 'Oxblood', deep: '#6e1f26', bright: '#d8828a' },
  madder: { name: 'Madder', deep: '#8a2e44', bright: '#e58ea3' },
  rust: { name: 'Rust', deep: '#8a3a1e', bright: '#e59a78' },
  ochre: { name: 'Ochre', deep: '#7a4f0e', bright: '#e0b45c' },
  olive: { name: 'Olive', deep: '#4a4f20', bright: '#bfc27a' },
  bottle: { name: 'Bottle green', deep: '#24493a', bright: '#7fbf9e' },
  teal: { name: 'Teal', deep: '#1d5157', bright: '#79c2c8' },
  navy: { name: 'Navy', deep: '#1f3354', bright: '#8fb0e0' },
  indigo: { name: 'Indigo', deep: '#33306b', bright: '#a8a4e6' },
  plum: { name: 'Plum', deep: '#4f2a4a', bright: '#c99ac0' },
  slate: { name: 'Slate', deep: '#3e4a56', bright: '#a9b6c4' },
  charcoal: { name: 'Charcoal', deep: '#2f2d2b', bright: '#c4bfb6' },
} as const

export type ClothId = keyof typeof CLOTHS

/** Text on deep cloth, and on bright cloth. */
export const ON_DEEP = '#f7f3ea'
export const ON_BRIGHT = '#15130f'

/**
 * Foil: the flat gold stamped on cloth. Only for the wordmark and spine
 * titles, and only at display sizes - it holds 3:1 on every deep cloth,
 * which is the floor for large text, not for small.
 */
export const FOIL = '#d9b867'

/** The cloths with a hue, which a coloured cover can be matched to. */
export const CHROMATIC: readonly ClothId[] = [
  'oxblood', 'madder', 'rust', 'ochre', 'olive', 'bottle', 'teal', 'navy', 'indigo', 'plum',
]

export function isClothId(value: unknown): value is ClothId {
  return typeof value === 'string' && Object.hasOwn(CLOTHS, value)
}

/**
 * A cloth for a book with no cover to take one from: chosen by its title,
 * so the same book is always bound the same way, and two books with no
 * cover do not all come out the same colour.
 */
export function clothForTitle(title: string): ClothId {
  let h = 0x811c9dc5
  for (let i = 0; i < title.length; i++) {
    h ^= title.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return CHROMATIC[(h >>> 0) % CHROMATIC.length]
}

/** The book's cloth: its stored one when there is one, else its title's. */
export function clothOf(book: { cloth?: string | null; title: string }): ClothId {
  return isClothId(book.cloth) ? book.cloth : clothForTitle(book.title)
}

/**
 * Inline style that binds an element to a cloth. globals.css resolves
 * `--cloth` and `--on-cloth` to the deep or the bright tone by ground, so
 * everything inside just uses those two.
 */
export function clothStyle(id: ClothId): Record<string, string> {
  const c = CLOTHS[id]
  return { '--cloth-deep': c.deep, '--cloth-bright': c.bright }
}
