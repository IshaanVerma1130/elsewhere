import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { SettingsPanel } from '../SettingsPanel'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { DEFAULT_READING } from '@/lib/reading-settings'

// Node's own experimental localStorage shadows jsdom's, and jsdom has no
// matchMedia: stand in for both, as the theme toggle's tests do.
const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
  useReaderChrome.setState({ panel: 'settings' })
})
afterEach(() => vi.unstubAllGlobals())

describe('the Aa panel', () => {
  it('saves a customise change with every setting, so nothing it did not touch is reset', async () => {
    const put = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', put)
    render(<SettingsPanel initial={{ ...DEFAULT_READING, bold: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Customise' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Wide' }))
    })
    const body = JSON.parse(put.mock.calls[0][1].body)
    expect(body).toMatchObject({ margins: 'wide', bold: true, wordHighlight: true })
  })

  it('offers six themes', () => {
    render(<SettingsPanel initial={DEFAULT_READING} />)
    const themes = screen.getByRole('radiogroup', { name: 'Theme' })
    expect(themes.querySelectorAll('[role="radio"]')).toHaveLength(6)
  })
})
