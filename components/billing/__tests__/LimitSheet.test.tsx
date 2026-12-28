import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { LimitSheet } from '../LimitSheet'

// jsdom implements neither; Sheet calls them from an effect.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

afterEach(() => vi.unstubAllGlobals())

const usage = (billingConfigured: boolean) => ({
  plan: 'free',
  narration: { usedMs: 0, limitMs: 72_000_000, resetsAt: '2026-11-01T00:00:00.000Z' },
  cloud: { usedBytes: 0, quotaBytes: 1_000_000_000 },
  // 7, not Free's 5: the figure only comes from a loaded usage, so seeing it
  // on screen proves the fetch has been read.
  books: { count: 7, limit: 7 },
  canManageBilling: false,
  billingConfigured,
})

describe('LimitSheet', () => {
  it('offers membership only when billing is on, the usage was read and the account is Free', async () => {
    // The sheet exists to say what stopped someone and what to do about it.
    // A price and a "Become a member" button for a plan that cannot be
    // bought (billing off), is already held (Member) - or while the usage,
    // which says whether it can, is unknown - would be a promise the app
    // cannot keep. The free way forward is always there.
    const reply = (res: Response) => vi.stubGlobal('fetch', vi.fn(async () => res))
    const open = () => render(<LimitSheet reason="books" open onClose={() => {}} />)
    const forward = 'Delete a finished book to add another.'

    reply(Response.json(usage(true)))
    const on = open()
    await waitFor(() => expect(screen.getByRole('link', { name: 'Become a member' })).toBeDefined())
    expect(screen.getByRole('link', { name: 'Become a member' }).getAttribute('href')).toBe('/pricing')
    expect(screen.getByText(/\$6\/month, or \$60\/year/)).toBeDefined()
    expect(screen.getByText(forward)).toBeDefined()
    on.unmount()

    // Usage that loaded but offers nothing. Each waits for something only
    // the loaded usage can put on screen (the account's own figure, or the
    // reset date), so the absence below is not just "not yet".
    const loaded = [
      { res: Response.json(usage(false)), reason: 'books' as const, text: 'Your shelf holds 7 books on Free.' },
      { res: Response.json({ ...usage(true), plan: 'member' }), reason: 'hours' as const, text: 'Your hours reset on 1 November. Everything made so far is saved.' },
    ]
    for (const { res, reason, text } of loaded) {
      reply(res)
      const off = render(<LimitSheet reason={reason} open onClose={() => {}} />)
      await waitFor(() => expect(screen.getByText(text)).toBeDefined())
      expect(screen.queryByRole('link', { name: 'Become a member' })).toBeNull()
      expect(screen.queryByText(/\$6/)).toBeNull()
      off.unmount()
    }

    // The fetch failing says nothing about the account: figure-free words.
    reply(new Response('{}', { status: 500 }))
    const failed = open()
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
    // Let the failed response run through the component's promise chain
    // (res.ok false -> null -> setUsage) before looking: "called" is only
    // the start of it, and an offer built on a failed read would appear after.
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(screen.getByText('Your shelf is full.')).toBeDefined()
    expect(screen.getByText(forward)).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Become a member' })).toBeNull()
    failed.unmount()
  })
})
