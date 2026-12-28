import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockAuth, mockRedirect } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockRedirect: vi.fn(),
}))

// lib/auth.ts calls NextAuth(...) at module scope, which would otherwise
// construct a real Google provider + DrizzleAdapter(db, ...) — and
// importing `db` throws when DATABASE_URL is unset (by design, see
// lib/db/index.ts). Stub every module lib/auth.ts touches besides the two
// helpers under test so the module loads without a live DB, and so we can
// control what `auth()` returns per test.
vi.mock('next-auth', () => ({
  default: () => ({
    handlers: {},
    auth: mockAuth,
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}))
vi.mock('next-auth/providers/google', () => ({ default: vi.fn() }))
vi.mock('@auth/drizzle-adapter', () => ({ DrizzleAdapter: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))

const { requireUserId, requireUserIdOrRedirect } = await import('../auth')

beforeEach(() => {
  mockAuth.mockReset()
  mockRedirect.mockReset()
})

describe('requireUserId', () => {
  it('throws when there is no session', async () => {
    mockAuth.mockResolvedValueOnce(null)
    await expect(requireUserId()).rejects.toThrow('UNAUTHORIZED')
  })

  it('returns the id when there is a session', async () => {
    mockAuth.mockResolvedValueOnce({ user: { id: 'user-1' } })
    await expect(requireUserId()).resolves.toBe('user-1')
  })
})

describe('requireUserIdOrRedirect', () => {
  it('redirects to /signin when there is no session', async () => {
    mockAuth.mockResolvedValueOnce(null)
    // Real next/navigation redirect() never returns (it throws to interrupt
    // rendering) — mirror that so the code path matches production instead
    // of falling through to `session.user.id` on a null session.
    mockRedirect.mockImplementationOnce(() => {
      throw new Error('NEXT_REDIRECT')
    })
    await expect(requireUserIdOrRedirect()).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRedirect).toHaveBeenCalledWith('/signin')
  })

  it('returns the id when there is a session', async () => {
    mockAuth.mockResolvedValueOnce({ user: { id: 'user-1' } })
    await expect(requireUserIdOrRedirect()).resolves.toBe('user-1')
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
