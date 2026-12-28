import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { WelcomeStatus } from '../WelcomeStatus'

afterEach(() => vi.unstubAllGlobals())

describe('WelcomeStatus', () => {
  it('points a new member at their account page only once the server says they are one', async () => {
    // Before the webhook lands the account page still reads Free and offers
    // "Become a member", which would contradict the page the buyer just paid on.
    const plans = ['free', 'member']
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ plan: plans.length > 1 ? plans.shift() : plans[0] })))
    render(<WelcomeStatus />)

    expect(screen.queryByRole('link', { name: 'Membership and billing' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('link', { name: 'Membership and billing' }).getAttribute('href')).toBe('/account'), { timeout: 4000 })
  })
})
