import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))

import { ChangePlan } from '../ChangePlan'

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

describe('ChangePlan', () => {
  it('keeps saying which plan it switched to after the page re-renders on the new one', async () => {
    // Paddle's webhook updates our row within seconds, and the page refreshes
    // with the new interval while the sheet is still open. The sheet worked the
    // target out from that prop, so a switch to monthly read "changing to
    // yearly" the moment it succeeded.
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ ok: true, to: 'month' })
        : Response.json({
            to: 'month',
            chargeNow: { total: '0', currencyCode: 'USD' },
            result: { action: 'credit', amount: '9000', currencyCode: 'USD' },
            nextBilledAt: '2026-12-03T00:00:00.000Z',
          }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ChangePlan interval="year" />)

    fireEvent.click(screen.getByRole('button', { name: 'Switch to monthly' }))
    await screen.findByText(/\$90 is credited to your account/)
    fireEvent.click(screen.getAllByRole('button', { name: 'Switch to monthly' })[1])
    await screen.findByText(/changing to monthly/)

    rerender(<ChangePlan interval="month" />)

    await waitFor(() => expect(screen.getByText(/changing to monthly/)).toBeDefined())
    expect(screen.queryByText(/changing to yearly/)).toBeNull()
  })
})
