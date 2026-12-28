import { describe, it, expect } from 'vitest'
import { themeFromStorage, autoPairFromStorage, resolveTheme } from '../theme'

describe('choosing the ground to paint', () => {
  it('knows the six grounds and nothing else', () => {
    for (const t of ['light', 'dark', 'warm', 'newsprint', 'night', 'lamplight']) expect(themeFromStorage(t)).toBe(t)
    expect(themeFromStorage('sepia')).toBeNull()
  })

  it('Auto is retired: a reader who had it lands on what the device shows now', () => {
    const pair = { light: 'warm', dark: 'night' } as const
    expect(resolveTheme('newsprint', pair, true)).toBe('newsprint')
    // Their own day/night pair still decides which ground they are pinned to.
    expect(resolveTheme(null, pair, true)).toBe('night')
    expect(resolveTheme(null, pair, false)).toBe('warm')
    // No pair, or a first visit: the device's light or dark - never left
    // unset, which is what kept following the device.
    expect(resolveTheme(null, null, true)).toBe('dark')
    expect(resolveTheme(null, null, false)).toBe('light')
  })

  it('ignores a malformed or unknown pair rather than painting a ground no block answers to', () => {
    expect(autoPairFromStorage('{"light":"warm","dark":"sepia"}')).toBeNull()
    expect(autoPairFromStorage('not json')).toBeNull()
    expect(autoPairFromStorage(null)).toBeNull()
    expect(autoPairFromStorage('{"light":"warm","dark":"night"}')).toEqual({ light: 'warm', dark: 'night' })
  })
})
