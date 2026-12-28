import { describe, it, expect, vi, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { PortalButton } from '../PortalButton'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('PortalButton', () => {
  it("opens Paddle in a new tab and refreshes the page when the member comes back", async () => {
    // Regression: Paddle's portal has no return URL, so the member stayed on
    // Paddle's page after cancelling, and our page, opened in the same tab,
    // was gone. The portal goes in a tab of its own, and coming back to ours
    // must re-read the billing state.
    const tab = { opener: 'x', location: { href: '' }, close: vi.fn() }
    vi.stubGlobal('open', vi.fn(() => tab))
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: 'https://portal.paddle.com/x' })))
    render(<PortalButton action="update_payment_method">Update card</PortalButton>)

    fireEvent.click(screen.getByRole('button', { name: 'Update card' }))
    await waitFor(() => expect(tab.location.href).toBe('https://portal.paddle.com/x'))
    expect(tab.opener).toBeNull()
    expect(refresh).not.toHaveBeenCalled()

    fireEvent(window, new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(1)
    // One return is one refresh; a later focus with nothing opened does nothing.
    fireEvent(window, new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
