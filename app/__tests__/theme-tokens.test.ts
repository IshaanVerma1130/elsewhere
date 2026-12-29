import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { CLOTHS, FOIL, ON_BRIGHT, ON_DEEP } from '@/lib/cloth/swatches'

const css = readFileSync('app/globals.css', 'utf8')

type Ground = 'light' | 'dark' | 'warm' | 'newsprint' | 'night' | 'lamplight'
const GROUNDS: Ground[] = ['light', 'dark', 'warm', 'newsprint', 'night', 'lamplight']
const MARKS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const

/** The light tokens live in the first `:root`; dark and warm in their explicit opt-in blocks. */
function tokens(which: Ground): Record<string, string> {
  const block =
    which === 'light'
      ? /:root\s*\{([\s\S]*?)\n\}/.exec(css)
      : new RegExp(
          `:root\\[data-theme="${which}"\\],\\s*\\[data-theme-scope="${which}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`,
        ).exec(css)
  expect(block, `no ${which} token block found`).not.toBeNull()
  const out: Record<string, string> = {}
  for (const m of block![1].matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})/gi)) out[m[1]] = m[2]
  return out
}

/** The scoped light block, which is separate from :root. */
function lightScope(): Record<string, string> {
  const block = /\n\[data-theme-scope="light"\]\s*\{([\s\S]*?)\n\}/.exec(css)
  expect(block, 'no light scope block found').not.toBeNull()
  const out: Record<string, string> = {}
  for (const m of block![1].matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})/gi)) out[m[1]] = m[2]
  return out
}

/** Perceived lightness, enough to say which of two greys is the lighter. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two colours. */
function ratio(x: string, y: string): number {
  const [a, b] = [luminance(x), luminance(y)].sort((p, q) => q - p)
  return (a + 0.05) / (b + 0.05)
}

/** CIE76 distance: how far apart two colours look, which a lightness ratio cannot say for two pastels. */
function deltaE(x: string, y: string): number {
  const lab = (hex: string) => {
    const n = parseInt(hex.slice(1), 16)
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
    const [fx, fy, fz] = [
      f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047),
      f(0.2126 * r + 0.7152 * g + 0.0722 * b),
      f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883),
    ]
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
  }
  const [p, q] = [lab(x), lab(y)]
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

describe('a ground is a whole set', () => {
  it('warm, newsprint, night and lamplight override every token ink does, so nothing quietly keeps paper’s value', () => {
    for (const which of ['warm', 'newsprint', 'night', 'lamplight'] as const) {
      const t = tokens(which)
      for (const name of Object.keys(tokens('dark'))) expect(t[name], `${which} ${name}`).toBeDefined()
      // The mark lines are shared mid-tones for paper and ink; on a deeper
      // ground the yellow one drops under 3:1, so each carries its own.
      for (const m of MARKS) expect(t[`--mark-${m}-line`], `${which} ${m} line`).toBeDefined()
    }
  })

  it('a light scope sets every token :root does, so a light stage never inherits the site’s tokens', () => {
    // Inside a dark site an element inherits dark tokens; the scope block is
    // the only thing that resets them, so a token missing there leaks through.
    const scope = lightScope()
    for (const name of Object.keys(tokens('light'))) expect(scope[name], `light scope ${name}`).toBeDefined()
  })

  it('lets warm and newsprint win over a dark operating system', () => {
    // The dark values apply under prefers-color-scheme unless the reader
    // chose light. Without the exclusion a reader who chose warm on a dark
    // OS would get ink tokens on a warm-tagged page.
    const media = /@media \(prefers-color-scheme: dark\)\s*\{\s*(:root[^{]*)\{/.exec(css)
    expect(media![1]).toContain(':not([data-theme="warm"])')
    expect(media![1]).toContain(':not([data-theme="newsprint"])')
    // A dark OS must not paint ink tokens over a chosen night ground: the
    // media block's :not() chain out-specifies a single [data-theme] block.
    expect(media![1]).toContain(':not([data-theme="night"])')
    expect(media![1]).toContain(':not([data-theme="lamplight"])')
  })

  it('reads at 4.5:1 on every ground: the text ramp, ink on every wash, series on their text colour', () => {
    for (const which of GROUNDS) {
      const t = tokens(which)
      for (const name of ['--ink', '--ink-soft', '--ink-faint', '--ink-dim'])
        expect(ratio(t[name], t['--ground']), `${which} ${name} on ground`).toBeGreaterThanOrEqual(4.5)
      for (const m of MARKS)
        expect(ratio(t['--ink'], t[`--mark-${m}`]), `${which} ink on ${m} wash`).toBeGreaterThanOrEqual(4.5)
      for (const name of Object.keys(t).filter((k) => k.startsWith('--series-')))
        expect(ratio(t[name], t['--on-series']), `${which} ${name} against its text`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('draws making and ready, the Studio’s two state colours, as graphics that read on every ground', () => {
    // Bars, rings and dots beside the state's printed word: the 3:1 graphics
    // floor, on every ground the Studio can open over.
    for (const which of GROUNDS) {
      const t = tokens(which)
      for (const name of ['--making', '--series-ready'])
        expect(ratio(t[name], t['--ground']), `${which} ${name} on ground`).toBeGreaterThanOrEqual(3)
    }
  })

  it('keeps the five washes distinguishable, and warm’s mark lines visible as graphics (3:1)', () => {
    for (const which of GROUNDS) {
      const t = tokens(which)
      for (let i = 0; i < MARKS.length; i++)
        for (let j = i + 1; j < MARKS.length; j++)
          expect(
            deltaE(t[`--mark-${MARKS[i]}`], t[`--mark-${MARKS[j]}`]),
            `${which}: ${MARKS[i]} and ${MARKS[j]} washes look alike`,
          ).toBeGreaterThan(10)
    }
    for (const which of ['warm', 'newsprint', 'night', 'lamplight'] as const) {
      const t = tokens(which)
      for (const m of MARKS)
        expect(ratio(t[`--mark-${m}-line`], t['--ground']), `${which} ${m} line`).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('the ground behind the row you are in', () => {
  it('is defined on every ground', () => {
    for (const which of GROUNDS) expect(tokens(which)['--ground-active']).toBeDefined()
  })

  it('steps away from its own ground, in the direction that ground has room', () => {
    // The bug this exists for: the row used `ground-sunk`, which is DARKER
    // than the ground in BOTH themes. On paper that reads as a recessed
    // surface; on ink it recedes into the page and the current chapter was
    // not marked at all. A selected row has to move away from the ground,
    // and on a dark ground the only direction with room is up.
    for (const which of ['light', 'warm', 'newsprint'] as const) {
      const t = tokens(which)
      expect(luminance(t['--ground-active']), which).toBeLessThan(luminance(t['--ground']))
    }
    for (const which of ['dark', 'night', 'lamplight'] as const) {
      const t = tokens(which)
      expect(luminance(t['--ground-active']), which).toBeGreaterThan(luminance(t['--ground']))
    }
  })

  it('is far enough from the ground to be seen', () => {
    for (const which of GROUNDS) {
      const t = tokens(which)
      const delta = Math.abs(luminance(t['--ground-active']) - luminance(t['--ground']))
      expect(delta, `${which} row is indistinguishable from its ground`).toBeGreaterThan(0.008)
    }
  })

  it('keeps body ink legible on it', () => {
    for (const which of GROUNDS) {
      const t = tokens(which)
      const [a, b] = [luminance(t['--ink']), luminance(t['--ground-active'])].sort((x, y) => y - x)
      expect((a + 0.05) / (b + 0.05), `${which} ink on the active row`).toBeGreaterThan(4.5)
    }
  })
})

describe('a text selection', () => {
  it('is its own value on both grounds, and readable', () => {
    // It used to be the narration wash. Once the reader can mark a
    // passage in yellow, a selection that looks like a mark is a
    // selection that lies about what it is.
    for (const which of GROUNDS) {
      const t = tokens(which)
      expect(t['--selection'], `${which} selection`).toBeDefined()
      const [a, b] = [luminance(t['--ink']), luminance(t['--selection'])].sort((x, y) => y - x)
      expect((a + 0.05) / (b + 0.05), `${which} ink on a selection`).toBeGreaterThan(4.5)
    }
  })
})

describe('the dimmed halo around the narrated line', () => {
  /** Perceptual lightness. WCAG ratios are the wrong tool for comparing two darks. */
  function lstar(hex: string): number {
    const y = luminance(hex)
    return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y
  }

  it('steps further from full ink on the light grounds than on ink', () => {
    // The bug this exists for: ink-soft was used on both grounds because
    // the contrast RATIO between it and full ink is nearly identical on
    // each (~2.0 and ~2.1). On paper it was invisible anyway - dark on
    // light compresses the dark end, so everything from #15130f to
    // #4b463d just reads as black. Paper therefore dims further.
    const dark = tokens('dark')
    const darkStep = Math.abs(lstar(dark['--ink-dim']) - lstar(dark['--ink']))

    // Warm is dark-on-light too, so it compresses the dark end the same way.
    for (const which of ['light', 'warm', 'newsprint'] as const) {
      const t = tokens(which)
      const step = Math.abs(lstar(t['--ink-dim']) - lstar(t['--ink']))
      expect(step, which).toBeGreaterThan(darkStep)
      // And bigger than the value that was not enough to see.
      expect(step, which).toBeGreaterThan(Math.abs(lstar(t['--ink-soft']) - lstar(t['--ink'])))
    }
  })

  it('never dims past the floor of the text ramp', () => {
    // Dimmed text is still text. Faint ink is the documented floor and
    // nothing may sit below it.
    for (const which of GROUNDS) {
      const t = tokens(which)
      const [a, b] = [luminance(t['--ink-dim']), luminance(t['--ground'])].sort((x, y) => y - x)
      expect((a + 0.05) / (b + 0.05), `${which} dimmed text on its ground`).toBeGreaterThan(4.5)
    }
  })

  it('binds every book in a cloth whose text and edge read on every ground', () => {
    // A cloth is chosen by the cover, not by a designer looking at it, so
    // every one has to hold on every ground a reader can choose: deep cloth
    // on the light grounds, bright cloth on the dark ones, where a deep
    // navy would vanish into black.
    const light = (['light', 'warm', 'newsprint'] as const).map((g) => tokens(g)['--ground'])
    const dark = (['dark', 'night', 'lamplight'] as const).map((g) => tokens(g)['--ground'])
    for (const [id, c] of Object.entries(CLOTHS)) {
      expect(ratio(ON_DEEP, c.deep), `${id} text on deep`).toBeGreaterThanOrEqual(4.5)
      expect(ratio(ON_BRIGHT, c.bright), `${id} text on bright`).toBeGreaterThanOrEqual(4.5)
      // Foil is display-only, so it answers to the large-text floor.
      expect(ratio(FOIL, c.deep), `${id} foil`).toBeGreaterThanOrEqual(3)
      for (const g of light) expect(ratio(c.deep, g), `${id} deep edge on ${g}`).toBeGreaterThanOrEqual(3)
      for (const g of dark) expect(ratio(c.bright, g), `${id} bright edge on ${g}`).toBeGreaterThanOrEqual(3)
    }
  })
})
