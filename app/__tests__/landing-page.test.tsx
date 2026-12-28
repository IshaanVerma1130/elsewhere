import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'

const auth = vi.fn()
const redirect = vi.fn()

vi.mock('@/lib/auth', () => ({ auth: () => auth() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }))
// next/font runs at build time; the landing page's two faces only need a class.
vi.mock('next/font/google', () => ({
  Newsreader: () => ({ variable: 'ed-display' }),
  Geist: () => ({ variable: 'ed-sans' }),
  JetBrains_Mono: () => ({ variable: 'ed-mono' }),
}))

import Home from '../page'

beforeEach(() => {
  auth.mockReset()
  redirect.mockReset()
  // The page's motion reads (prefers-reduced-motion) on mount, which jsdom
  // does not provide. Reduced motion is the honest stub: every animation
  // boots nothing and renders its still frame, which is what jsdom can show.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe('the front door', () => {
  it('is open to a signed-in reader too: it reads no session and never redirects', async () => {
    // `/` used to send anyone with a session to /library, so the landing page
    // could not be opened while signed in. /signin does that hand-off now.
    auth.mockResolvedValue({ user: { email: 'reader@example.com' } })
    render((await Home()) as ReactElement)
    expect(auth).not.toHaveBeenCalled()
    expect(redirect).not.toHaveBeenCalled()
    expect(screen.getAllByRole('link', { name: /sign in/i }).length).toBeGreaterThan(0)
  })

  it('pitches the product to a stranger rather than an auth wall', async () => {
    // `/` redirected to `/library`, which redirected to `/signin`. The first
    // thing anyone arriving at the domain saw was a sign-in card warning
    // about an allowlist.
    auth.mockResolvedValue(null)
    render((await Home()) as ReactElement)
    expect(screen.getAllByRole('link', { name: /sign in/i }).length).toBeGreaterThan(0)
  })

  it('composes the sections in one document, with one h1 and anchors that land', async () => {
    // Each section is built on its own; this guards the seam they meet at:
    // that page.tsx still renders all of them, the header's anchors point at
    // real sections, there is one h1, and the structured data is present.
    auth.mockResolvedValue(null)
    const { container } = render((await Home()) as ReactElement)

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)

    const nav = screen.getByRole('navigation', { name: /landing page/i })
    const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href')!)
    // The sections, and the two pages the header leads to.
    expect(hrefs.filter((href) => !href.startsWith('#'))).toEqual(['/store', '/changelog'])
    const targets = hrefs.filter((href) => href.startsWith('#')).map((href) => href.slice(1))
    expect(targets).toEqual(['why', 'features', 'how', 'pricing', 'faq'])
    for (const id of targets) expect(container.querySelector(`#${id}`), id).not.toBeNull()

    expect(container.querySelectorAll('script[type="application/ld+json"]').length).toBeGreaterThan(0)
  })
})
