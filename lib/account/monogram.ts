import { CLOTHS, type ClothId } from '@/lib/cloth/swatches'

/** A letter or a number in any script: what a monogram is allowed to be made of. */
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u

/**
 * Initials of these scripts come in pairs. Any other first initial (Han,
 * Hangul, Kana, Thai, Arabic, Devanagari...) stands alone: a Han character
 * is already a whole syllable and is drawn as wide as two Latin capitals,
 * and "first and last word" is not how those names are built.
 */
const PAIRED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]$/u

const firstOf = (text: string): string | undefined => text.match(LETTER_OR_NUMBER)?.[0]

/**
 * The initials stamped on the plate: the first letter of the first and
 * last words of the name, so "Ada King Lovelace" is AL and "Cher" is C.
 * A first initial that is not Latin, Greek or Cyrillic is the only one
 * ("李 小龍" is 李).
 *
 * The name is composed first (NFC): a decomposed "Ünal" is a U followed by
 * a combining mark, which is not a letter, and would read as a plain U.
 *
 * Leading characters that are not letters or numbers are skipped, so a name
 * that opens with an emoji ("🎧 Sam Lee") reads SL rather than putting an
 * emoji where the plate's face has no glyph for it. With no name to read
 * (null, blank, or nothing but symbols) the plate takes the first letter or
 * number of the email, which every account has.
 */
export function monogram(name: string | null, email: string): string {
  const initials = (name ?? '')
    .normalize('NFC')
    .split(/\s+/)
    .map(firstOf)
    .filter((initial): initial is string => initial !== undefined)
  if (initials.length === 0) return (firstOf(email.normalize('NFC')) ?? '?').toUpperCase()
  const first = initials[0]
  const last = initials[initials.length - 1]
  return (initials.length === 1 || !PAIRED.test(first) ? first : first + last).toUpperCase()
}

/**
 * The plate is always set in the cream ink (ON_DEEP) on the *deep* tone of a
 * cloth, so it draws from the deep cloths. Every cloth's deep tone takes that
 * ink today (theme-tokens.test holds the contrast); a future cloth whose deep
 * tone wanted the dark ink would have to be left off this list.
 */
const PLATE_CLOTHS = Object.keys(CLOTHS) as ClothId[]

/**
 * The cloth an account's plate is bound in: chosen by its id, so it is the
 * same on every visit and every device, and two accounts rarely match.
 */
export function bookplateCloth(userId: string): ClothId {
  // FNV-1a, as clothForTitle: stable across runs, no dependency.
  let h = 0x811c9dc5
  for (let i = 0; i < userId.length; i++) {
    h ^= userId.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return PLATE_CLOTHS[(h >>> 0) % PLATE_CLOTHS.length]
}
