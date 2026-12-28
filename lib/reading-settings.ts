import { ValidationError } from '@/lib/api/validation'

/**
 * Five steps, smallest first - the order the slider walks them in.
 *
 * Standard was 19px on every screen, which read as large type; it is 17.5px
 * now, and the old Standard is Large. The names 'small', 'standard' and
 * 'large' are kept because they are stored against the account, so a saved
 * choice still resolves - one step smaller than it was, like the default.
 */
export const READING_SIZES = {
  xsmall: 0.9375,
  small: 1,
  standard: 1.09375,
  large: 1.1875,
  xlarge: 1.3125,
} as const
export const READING_LEADINGS = { tight: 1.55, standard: 1.75, loose: 2 } as const
export const READING_FACES = ['literata', 'hyperlegible', 'source-serif', 'archivo'] as const
/**
 * Margins, as the text column's maximum width: wider margins, narrower
 * column. Normal is the 68ch measure the reader has always used.
 */
export const READING_MARGINS = { narrow: '76ch', standard: '68ch', wide: '60ch' } as const
/**
 * Margins in Pages. The spread is usually limited by the window, not by two
 * measures side by side, so a narrower measure alone changed nothing there:
 * the margins are also the room kept either side of the spread (never less
 * than the page-turn buttons need) and the gutter between its columns.
 */
export const READING_PAGE_MARGINS = {
  narrow: { side: '5rem', gap: '3rem' },
  standard: { side: '7rem', gap: '4rem' },
  wide: { side: '10rem', gap: '6rem' },
} as const

export type ReadingSettings = {
  size: keyof typeof READING_SIZES
  face: (typeof READING_FACES)[number]
  leading: keyof typeof READING_LEADINGS
  /** Underline the word being spoken. On unless the reader turns it off. */
  wordHighlight: boolean
  margins: keyof typeof READING_MARGINS
  justify: boolean
  /** Body text at weight 500 rather than 400. */
  bold: boolean
}

export const DEFAULT_READING: ReadingSettings = {
  size: 'standard',
  face: 'literata',
  leading: 'standard',
  wordHighlight: true,
  margins: 'standard',
  justify: false,
  bold: false,
}

const isKey = <T extends object>(o: T, v: unknown): v is keyof T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(o, v)

/**
 * What a save carries. A client older than a setting omits it, and an
 * absent one is left as stored (saveReadingSettings): defaulting it here
 * would let a stale tab write its default over the reader's choice the
 * first time it changed the type size.
 */
export type ReadingSettingsUpdate = Pick<ReadingSettings, 'size' | 'face' | 'leading'> &
  Partial<Pick<ReadingSettings, 'wordHighlight' | 'margins' | 'justify' | 'bold'>>

/** Only the known names get through: they become CSS on the reader. */
export function parseReadingSettings(body: unknown): ReadingSettings {
  const u = parseReadingUpdate(body)
  // Reading: absent means the default. The word underline's default is on,
  // so a client from before it existed does not silently turn it off.
  return {
    size: u.size,
    face: u.face,
    leading: u.leading,
    wordHighlight: u.wordHighlight ?? true,
    margins: u.margins ?? 'standard',
    justify: u.justify ?? false,
    bold: u.bold ?? false,
  }
}

const optionalBool = (v: unknown, what: string): boolean | undefined => {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'boolean') throw new ValidationError(`Unknown ${what}`)
  return v
}

/** The same checks for a save, with every newer setting left optional. */
export function parseReadingUpdate(body: unknown): ReadingSettingsUpdate {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected reading settings')
  const { size, face, leading, wordHighlight, margins, justify, bold } = body as Record<string, unknown>
  if (!isKey(READING_SIZES, size)) throw new ValidationError('Unknown size')
  if (typeof face !== 'string' || !(READING_FACES as readonly string[]).includes(face)) {
    throw new ValidationError('Unknown face')
  }
  if (!isKey(READING_LEADINGS, leading)) throw new ValidationError('Unknown spacing')
  if (margins !== undefined && margins !== null && !isKey(READING_MARGINS, margins)) {
    throw new ValidationError('Unknown margins')
  }
  return {
    size,
    face: face as ReadingSettings['face'],
    leading,
    wordHighlight: optionalBool(wordHighlight, 'word highlight'),
    margins: (margins ?? undefined) as ReadingSettings['margins'] | undefined,
    justify: optionalBool(justify, 'justify'),
    bold: optionalBool(bold, 'bold'),
  }
}

/** Each face with the fallbacks it degrades to while it loads. */
const FACE_STACK: Record<ReadingSettings['face'], string> = {
  literata: 'var(--font-literata), Georgia, serif',
  hyperlegible: 'var(--font-hyperlegible), var(--font-literata), Georgia, serif',
  'source-serif': 'var(--font-source-serif), var(--font-literata), Georgia, serif',
  archivo: 'var(--font-archivo), ui-sans-serif, system-ui, sans-serif',
}

/**
 * The CSS variables the reader reads. Applied inline, so first paint is right.
 *
 * The size is scaled by --reading-scale, which globals.css sets below 1 on a
 * phone, where a line is only ever a handful of words long. The three settings keep their
 * steps; the whole ladder moves down on the narrow screen.
 */
export function readingVars(s: ReadingSettings): Record<string, string> {
  return {
    // Divided by --ui-scale: the chrome's rem grows on a big window, and
    // the reading size already has its own ladder for that (--reading-scale).
    '--reading-size': `calc(${READING_SIZES[s.size]}rem * var(--reading-scale, 1) / var(--ui-scale, 1))`,
    '--reading-leading': String(READING_LEADINGS[s.leading]),
    '--reading-face': FACE_STACK[s.face],
    '--reading-measure': READING_MARGINS[s.margins],
    '--reading-pages-side': READING_PAGE_MARGINS[s.margins].side,
    '--reading-pages-gap': READING_PAGE_MARGINS[s.margins].gap,
    '--reading-align': s.justify ? 'justify' : 'start',
    '--reading-hyphens': s.justify ? 'auto' : 'manual',
    '--reading-weight': s.bold ? '500' : '400',
  }
}
