import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TopBand } from '../TopBand'
import { HeadBack } from '../HeadBack'

const auth = vi.fn()
vi.mock('@/lib/auth', () => ({ auth: () => auth() }))
vi.mock('../SignOutButton', () => ({
  SignOutButton: () => <button aria-label="Sign out" />,
}))
// Reads matchMedia on mount, which jsdom does not provide. Not what this
// file is about.
vi.mock('../ThemeToggle', () => ({ ThemeToggle: () => null }))
vi.mock('../LanguageSwitcher', () => ({ LanguageSwitcher: () => null }))

// The account menu fetches its usage when it opens; this file is about which
// rows the band offers, not what the meters say.
beforeEach(() => {
  auth.mockReset()
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})

const READER = { user: { id: 'u1', name: 'Reader One', email: 'reader@example.com' } }
const openAccount = () => fireEvent.click(screen.getByRole('button', { name: 'Account' }))

describe('the running head and the session', () => {
  it('offers no way out of an account you do not have', async () => {
    // /try is the one page built for strangers, and it rendered a Sign
    // out control to every one of them. The control is placed here on
    // purpose - so no page can forget the way out - which is exactly why
    // the decision has to come from the session and not from a prop a
    // page can get wrong.
    auth.mockResolvedValue(null)
    render(await TopBand({ title: 'Two Fairy Tales' }))
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('offers a way into settings when signed in', async () => {
    // /settings carries the Gemini key field, the data export and account
    // deletion, and for months nothing linked to it - reachable only by
    // typing the URL, which is why user_settings had no rows.
    auth.mockResolvedValue(READER)
    render(await TopBand({ title: 'Library' }))
    openAccount()
    const link = screen.getByRole('link', { name: 'Settings' })
    expect(link.getAttribute('href')).toBe('/settings')
  })

  it('offers no settings link to someone signed out', async () => {
    // The page requires a session, so a link would lead only to a redirect.
    auth.mockResolvedValue(null)
    render(await TopBand({ title: 'Two Fairy Tales' }))
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull()
  })

  it('offers it to someone signed in', async () => {
    auth.mockResolvedValue(READER)
    render(await TopBand({ title: 'Library' }))
    openAccount()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined()
  })
})

describe('the book page never strands the reader', () => {
  // Chapter and chunk jumps push history entries (ChapterNav, the glide
  // code), so the book page's Back used to follow the trail through those
  // reading positions instead of leaving the book - and there was no other
  // control back to the shelf. back="library" must skip the trail entirely.
  it('shows Library, not Back, even with a trail behind it', () => {
    sessionStorage.setItem('nav-trail', JSON.stringify(['/library', '/books/1']))
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})

    render(<HeadBack signedIn home={false} back="library" />)

    const link = screen.getByRole('link', { name: 'Back to Library' })
    expect(link.getAttribute('href')).toBe('/library')

    fireEvent.click(link)
    expect(historyBack).not.toHaveBeenCalled()

    historyBack.mockRestore()
  })
})
