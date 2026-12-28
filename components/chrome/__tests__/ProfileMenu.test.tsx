import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ProfileMenu } from '../ProfileMenu'
import type { AccountUsage } from '@/lib/billing/usage'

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

const usage = (over: Partial<AccountUsage>): AccountUsage => ({
  plan: 'free',
  narration: { usedMs: 0, limitMs: 72_000_000, resetsAt: '2026-12-01T00:00:00.000Z' },
  cloud: { usedBytes: 0, quotaBytes: 1_073_741_824 },
  books: { count: 1, limit: 5 },
  canManageBilling: false,
  billingConfigured: true,
  ...over,
})

async function openMenu(account: AccountUsage) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(account), { status: 200 }))
  render(<ProfileMenu user={{ id: 'u1', name: null, email: 'a@b.dev' }} billing signOut={<div />} />)
  fireEvent.click(screen.getByRole('button', { name: 'Account' }))
  // The plan badge only appears once the usage has arrived.
  await screen.findByText(account.plan === 'member' ? 'Member' : 'Free')
}

describe('the profile menu\'s account rows', () => {
  // Regression guard: Billing was shown only to accounts with a subscription
  // row, so a Free reader had no way to the account page, which is now the
  // home of their data, cloud storage and sign out. Account shows for every
  // account; Upgrade still follows the plan.
  it.each([
    { what: 'a Free account whose subscription lapsed', account: { plan: 'free', canManageBilling: true }, upgrade: true },
    { what: 'a Free account that never subscribed', account: { plan: 'free', canManageBilling: false }, upgrade: true },
    { what: 'a paying Member', account: { plan: 'member', canManageBilling: true }, upgrade: false },
    { what: 'the operator (a Member with no subscription)', account: { plan: 'member', canManageBilling: false }, upgrade: false },
  ] as const)('for $what', async ({ account, upgrade }) => {
    await openMenu(usage(account))

    expect(!!screen.queryByText(/Upgrade to Member/)).toBe(upgrade)
    expect(screen.getByRole('link', { name: 'Account' }).getAttribute('href')).toBe('/account')
  })

  it('shows Account with billing switched off, and no Upgrade', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(usage({ billingConfigured: false })), { status: 200 }))
    render(<ProfileMenu user={{ id: 'u1', name: null, email: 'a@b.dev' }} billing={false} signOut={<div />} />)
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    await screen.findByText('Free')

    expect(screen.getByRole('link', { name: 'Account' }).getAttribute('href')).toBe('/account')
    expect(screen.queryByText(/Upgrade to Member/)).toBeNull()
  })
})
