/**
 * What a PDF font's name says about how its text is set.
 *
 * A PDF has no bold or italic, only fonts, and a font's name is where its
 * weight and slant are written down: `Arial-BoldMT`, `WarnockPro-LightIt`,
 * `NimbusRomNo9L-MediItal`. The name comes with a subset tag in front
 * (`ABCDEF+`), which means nothing.
 *
 * The fonts a formula is set in are read as neither: `CMMI10` is maths
 * italic, and every variable in a paper is not being emphasised.
 */

export type Style = {
  bold?: boolean
  italic?: boolean
  mono?: boolean
  /** A small-capitals face: what a journal sets its section heads in. */
  caps?: boolean
  /** One of TeX's maths faces and its kin: the run is part of a formula. Never written out as markup. */
  math?: boolean
}

/** TeX's maths faces and their kin, where a slanted letter is a symbol and not a stress. */
const MATHS = /^(cm(mi|sy|ex|bsy|mib)\d*|ms[ab]m\d*|eu[frs]m\d*|rsfs\d*|lmmath|txsy|pxsy|esint|mt-?extra|symbol|.*math.*)$/i

const BOLD = /bold|black|heavy|semibold|demi(bold)?\b|cmbx|(^|[-_ ])(bd|medi)(ital|it)?$/i
const ITALIC = /ital|oblique|slant|cmti|cmsl|(^|[-_]|light|bold|regu|medi|semibold|book)it$/i
const CAPS = /caps|csc\d*$|smallcap|[-_]sc\d*$/i
const MONO = /mono|courier|consolas|menlo|cmtt|typewriter|inconsolata|sourcecode|lucidacons|andalemo/i

/**
 * `family` is the generic family PDF.js reports for the font ("monospace"
 * for a fixed-width one). It is believed only for a font with no name: a
 * font of arrows or of symbols has glyphs of one width too, and a table's
 * arrows are not code.
 */
export function styleOfFont(name: string | undefined, family?: string): Style {
  const bare = (name ?? '').replace(/^[A-Z]{6}\+/, '')
  const mono = MONO.test(bare) || (!bare && family === 'monospace')
  if (MATHS.test(bare)) return mono ? { mono, math: true } : { math: true }
  return {
    ...(BOLD.test(bare) ? { bold: true } : {}),
    ...(ITALIC.test(bare) ? { italic: true } : {}),
    ...(mono ? { mono } : {}),
    ...(CAPS.test(bare) ? { caps: true } : {}),
  }
}
