/**
 * Which MathML the reader will draw: the elements and attributes of MathML
 * Core, and nothing that can fetch, link or script. Shared by the extractor
 * (which serialises only these) and the reader (which rebuilds the tree
 * from only these again, rather than trusting what it stored).
 */
export const MATH_ELEMENTS = new Set([
  'math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msub', 'msup', 'msubsup',
  'munder', 'mover', 'munderover', 'mfrac', 'msqrt', 'mroot', 'mtable', 'mtr', 'mtd',
  'mstyle', 'mpadded', 'mphantom', 'mmultiscripts', 'mprescripts', 'none', 'merror',
])

export const MATH_ATTRIBUTES = new Set([
  'display', 'mathvariant', 'displaystyle', 'scriptlevel', 'columnalign', 'rowalign',
  'fence', 'separator', 'stretchy', 'symmetric', 'largeop', 'movablelimits', 'accent',
  'accentunder', 'linethickness', 'lspace', 'rspace', 'width', 'height', 'depth',
  'columnspan', 'rowspan', 'form', 'minsize', 'maxsize',
])

export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
