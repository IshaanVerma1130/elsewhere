import { applyPauses, applyRules } from './rules'
import type { TextEdit } from './edits'

export { toRawRange, type TextEdit } from './edits'

interface Piece {
  text: string
  rawStart: number
  rawEnd: number
  /** True while the piece is an unmodified slice of the raw text. */
  copied: boolean
}

/** The part of a piece covering its own characters [from, to). */
function sub(piece: Piece, from: number, to: number): Piece {
  if (from === 0 && to === piece.text.length) return piece
  const text = piece.text.slice(from, to)
  // A rewritten piece cannot be cut along raw lines, so each half keeps the
  // whole raw span it came from; a copied one is still 1:1.
  return piece.copied
    ? { text, rawStart: piece.rawStart + from, rawEnd: piece.rawStart + to, copied: true }
    : { text, rawStart: piece.rawStart, rawEnd: piece.rawEnd, copied: false }
}

/**
 * A string that remembers, for every character, which raw characters it was
 * rewritten from. It is edited only through `replace`, which mirrors
 * `String.prototype.replace` with a global RegExp and a replacer function.
 */
export class MappedText {
  private pieces: Piece[]

  constructor(raw: string) {
    this.pieces = raw ? [{ text: raw, rawStart: 0, rawEnd: raw.length, copied: true }] : []
  }

  get text(): string {
    return this.pieces.map((p) => p.text).join('')
  }

  /** Same contract as String.prototype.replace with a RegExp and a replacer function. */
  replace(pattern: RegExp, replacer: (match: string, ...args: any[]) => string): this {
    const text = this.text
    const flags = pattern.global ? pattern.flags : pattern.flags + 'g'
    const changes: { start: number; end: number; replacement: string }[] = []
    for (const m of text.matchAll(new RegExp(pattern.source, flags))) {
      const start = m.index
      // The same trailing arguments String.replace passes: the capture
      // groups, then offset and full string, then a groups object only when
      // the pattern has named groups. Offset and string are relative to the
      // text as it stands now, which is what the replacers were written for.
      const args: unknown[] = [...m.slice(1), start, text]
      if (m.groups) args.push(m.groups)
      const replacement = replacer(m[0], ...args)
      if (replacement !== m[0]) changes.push({ start, end: start + m[0].length, replacement })
      if (!pattern.global) break
    }
    if (changes.length === 0) return this

    const out: Piece[] = []
    let idx = 0
    let off = 0 // characters already consumed from pieces[idx]
    const take = (n: number): Piece[] => {
      const got: Piece[] = []
      while (n > 0) {
        const p = this.pieces[idx]
        const k = Math.min(n, p.text.length - off)
        got.push(sub(p, off, off + k))
        off += k
        n -= k
        if (off === p.text.length) {
          idx++
          off = 0
        }
      }
      return got
    }
    // Where the raw text stands at the current read position, for a match
    // that covers no characters.
    const rawHere = (): number => {
      const p = this.pieces[idx]
      if (!p) return this.pieces.length ? this.pieces[this.pieces.length - 1].rawEnd : 0
      return p.copied ? p.rawStart + off : p.rawStart
    }

    let pos = 0
    for (const { start, end, replacement } of changes) {
      out.push(...take(start - pos))
      const covered = take(end - start)
      const rawStart = covered.length ? Math.min(...covered.map((p) => p.rawStart)) : rawHere()
      const rawEnd = covered.length ? Math.max(...covered.map((p) => p.rawEnd)) : rawStart
      out.push({ text: replacement, rawStart, rawEnd, copied: false })
      pos = end
    }
    out.push(...take(text.length - pos))
    // Rewrites that deleted text (empty pieces) may trail the last character.
    out.push(...this.pieces.slice(idx))
    this.pieces = out
    return this
  }

  edits(): TextEdit[] {
    const edits: TextEdit[] = []
    let pos = 0
    for (const p of this.pieces) {
      const end = pos + p.text.length
      if (!p.copied) edits.push([pos, end, p.rawStart, p.rawEnd])
      pos = end
    }
    return edits
  }
}

/** The rules pipeline, with its map. `.text` is byte-identical to `new RulesNormalizer().normalize(raw)`. */
export function normalizeRulesWithMap(raw: string): { text: string; edits: TextEdit[] } {
  const mapped = applyRules(new MappedText(raw))
  return { text: mapped.text, edits: mapped.edits() }
}

/** What a voice that does not read English is given, with its map: the text as written, pauses aside. */
export function normalizePausesWithMap(raw: string): { text: string; edits: TextEdit[] } {
  const mapped = applyPauses(new MappedText(raw))
  return { text: mapped.text, edits: mapped.edits() }
}
