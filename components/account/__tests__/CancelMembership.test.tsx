import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ openBillingPortal: vi.fn(async () => {}), refresh: vi.fn() }))
vi.mock('@/lib/billing/portal-client', () => ({ openBillingPortal: mocks.openBillingPortal, takePortalOpened: () => false }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))

import { CancelMembership } from '../CancelMembership'

// jsdom implements neither; Sheet calls them from an effect.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const FREE = '5 books, 20 hours of narration a month and 1 GB of cloud audio'

describe('CancelMembership', () => {
  it("says what the account becomes before going to Paddle's cancel page", () => {
    // Paddle's own form says nothing about our books; this is the only place
    // a member is told what stopping costs, so it must come first.
    render(<CancelMembership scheduledCancel={false} until="2027-11-03T00:00:00.000Z" freeLimits={FREE} />)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel membership' }))

    expect(screen.getByText(/You keep Member until 3 November 2027/)).toBeDefined()
    expect(screen.getByText(new RegExp(FREE))).toBeDefined()
    expect(mocks.openBillingPortal).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Continue to cancel' }))
    expect(mocks.openBillingPortal).toHaveBeenCalledWith('cancel')
  })

  it('takes a scheduled cancel back and refreshes the page', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    render(<CancelMembership scheduledCancel until="2027-11-03T00:00:00.000Z" freeLimits={FREE} />)

    expect(screen.getByText(/ends on 3 November 2027/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Keep my membership' }))

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith('/api/billing/resume', { method: 'POST' })
  })
})
