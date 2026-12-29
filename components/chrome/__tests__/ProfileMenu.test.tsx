import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ProfileMenu } from '../ProfileMenu'

// The language picker drives the app router, which a bare render has none of.
vi.mock('../LanguageSwitcher', () => ({ LanguageSwitcher: () => null }))

// Node's own experimental localStorage shadows jsdom's, and jsdom has no
// matchMedia: stand in for both, as ThemeToggle.test.tsx does.
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  window.matchMedia = globalThis.matchMedia
})
afterEach(() => vi.unstubAllGlobals())

// The menu is the only way to the account page and to Settings.
it('links to the account page and Settings', () => {
  render(<ProfileMenu user={{ id: 'u1', name: null, email: 'a@example.com' }} signOut={<div />} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account' }))

  expect(screen.getByRole('link', { name: 'Account' }).getAttribute('href')).toBe('/account')
  expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')
})
