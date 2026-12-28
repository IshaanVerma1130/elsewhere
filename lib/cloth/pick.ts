import { CHROMATIC, CLOTHS, type ClothId } from './swatches'

/*
 * Which cloth a cover is bound in.
 *
 * Decided by hue, in OKLab, because that is the space where "the same
 * colour, lighter" stays the same hue: a pale blue cover and a navy one are
 * both bound navy. Near-greys - white paper, black ink, a photograph's
 * shadows - carry no hue worth matching and are left out of the vote, so a
 * white cover with a red title is bound red, not grey.
 */

type Lch = { l: number; c: number; h: number }

function toLinear(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function oklch(r: number, g: number, b: number): Lch {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: L, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180) / Math.PI }
}

function hex(h: string): Lch {
  return oklch(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16))
}

/** Hue of each coloured cloth, read from its bright tone, where the hue is clearest. */
const HUES = CHROMATIC.map((id) => ({ id, h: hex(CLOTHS[id].bright).h }))

/** Below this chroma a pixel is a grey, and does not vote. */
const GREY = 0.045
/** Less of the cover than this in colour, and it is bound in a neutral. */
const COLOURED_SHARE = 0.12

function hueGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/**
 * The cloth for a cover, from its pixels as packed RGB (3 bytes each).
 * Callers shrink the cover first; a few hundred pixels decide it as well
 * as a few million.
 */
export function clothFromPixels(rgb: Uint8Array | Buffer): ClothId {
  const votes = new Map<ClothId, number>()
  let pixels = 0
  let coloured = 0
  let lightness = 0
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const p = oklch(rgb[i], rgb[i + 1], rgb[i + 2])
    pixels++
    lightness += p.l
    if (p.c < GREY) continue
    coloured++
    let best = HUES[0]
    for (const cand of HUES) if (hueGap(p.h, cand.h) < hueGap(p.h, best.h)) best = cand
    // Weighted by chroma: a vivid title outvotes a muddy wash of the same size.
    votes.set(best.id, (votes.get(best.id) ?? 0) + p.c)
  }
  if (pixels === 0) return 'charcoal'
  if (coloured / pixels < COLOURED_SHARE) return lightness / pixels < 0.5 ? 'charcoal' : 'slate'
  let winner: ClothId = 'charcoal'
  let most = -1
  for (const [id, weight] of votes) if (weight > most) (most = weight), (winner = id)
  return winner
}
