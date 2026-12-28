export type Theme = 'light' | 'dark' | 'warm' | 'newsprint' | 'night' | 'lamplight'

/**
 * Which stored value is a ground we know. Anything else - a stale value, a
 * ground a later version dropped, a hand-edited key - is ignored, so the page
 * follows the operating system rather than carrying a data-theme no token
 * block answers to.
 *
 * Self-contained on purpose: app/layout.tsx inlines this function's source
 * into the pre-paint script, so the script and the toggle cannot disagree
 * about what counts as a ground. Nothing here may close over anything.
 */
export function themeFromStorage(v: string | null): Theme | null {
  return v === 'light' || v === 'dark' || v === 'warm' || v === 'newsprint' || v === 'night' || v === 'lamplight'
    ? v
    : null
}

/**
 * The light and dark grounds the retired Auto mode switched between. Only
 * read now, once, to pin an Auto reader to what their device shows.
 */
export type AutoPair = { light: Theme; dark: Theme }

/**
 * The stored Auto pair, or null when there is none or it names a ground we
 * do not know. Self-contained for the same reason as themeFromStorage: it is
 * inlined into the pre-paint script, so it repeats the six names rather
 * than calling out.
 */
export function autoPairFromStorage(v: string | null): AutoPair | null {
  try {
    const p = JSON.parse(v ?? 'null')
    const ok = (x: unknown) =>
      x === 'light' || x === 'dark' || x === 'warm' || x === 'newsprint' || x === 'night' || x === 'lamplight'
    return p && ok(p.light) && ok(p.dark) ? { light: p.light, dark: p.dark } : null
  } catch {
    return null
  }
}

/**
 * The ground to paint. There is no Auto any more: with no explicit choice
 * stored - a first visit, or a reader who had Auto on - it is whichever
 * ground the device resolves to right now (their Auto pair's, if they had
 * one), and the pre-paint script stores it, so from then on it is a choice
 * like any other. Self-contained: inlined into the pre-paint script.
 */
export function resolveTheme(stored: Theme | null, pair: AutoPair | null, prefersDark: boolean): Theme {
  if (stored) return stored
  return prefersDark ? (pair ? pair.dark : 'dark') : pair ? pair.light : 'light'
}
