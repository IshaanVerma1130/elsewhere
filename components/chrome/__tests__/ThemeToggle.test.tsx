import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { ThemeToggle } from '../ThemeToggle'
import { themeFromStorage } from '@/lib/theme'

// Node's own experimental localStorage shadows jsdom's and is absent without
// --localstorage-file, and jsdom has no matchMedia: stand in for both.
const store = new Map<string, string>()

beforeEach(() => {
  delete document.documentElement.dataset.theme
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  window.matchMedia = globalThis.matchMedia
})

describe('choosing the page colour', () => {
  it('sets the chosen ground on the page and remembers it', () => {
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: 'Page colour' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Newsprint' }))

    expect(document.documentElement.dataset.theme).toBe('newsprint')
    expect(store.get('theme')).toBe('newsprint')
  })
})

describe('the switch guard', () => {
  const flag = () => document.documentElement.hasAttribute('data-theme-switching')
  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).startViewTransition
  })

  // The flag turns every element transition off. If a transition that fails,
  // is skipped or is rejected never clears it, the page stays without
  // transitions for good.
  it.each([
    ['finishes', 'resolve'],
    ['is rejected', 'reject'],
  ])('holds element transitions off while the wipe runs, and releases them when it %s', async (_, outcome) => {
    let settle!: () => void
    const finished = new Promise<void>((resolve, reject) => {
      settle = outcome === 'resolve' ? resolve : () => reject(new Error('skipped'))
    })
    const updateCallbackDone = finished.catch(() => {})
    ;(document as unknown as Record<string, unknown>).startViewTransition = (cb: () => void) => {
      cb()
      return { finished, updateCallbackDone: outcome === 'resolve' ? updateCallbackDone : finished }
    }

    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: 'Page colour' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Warm' }))

    expect(document.documentElement.dataset.theme).toBe('warm')
    expect(flag()).toBe(true)

    await act(async () => {
      settle()
      await finished.catch(() => {})
    })
    expect(flag()).toBe(false)
  })
})

describe('which stored value is a ground', () => {
  it('accepts every ground, and ignores a value no token block answers to', () => {
    // The pre-paint script inlines this function, so a ground missing here
    // is a ground that flashes paper on every load.
    for (const t of ['light', 'dark', 'warm', 'newsprint']) expect(themeFromStorage(t)).toBe(t)
    expect(themeFromStorage('sepia')).toBeNull()
  })
})
