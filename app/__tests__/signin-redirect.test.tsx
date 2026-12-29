import { describe, it, expect, vi, beforeEach } from 'vitest'

const auth = vi.fn()
class Redirected extends Error {}
const redirect = vi.fn((url: string) => {
  throw new Redirected(url)
})

vi.mock('@/lib/auth', () => ({ auth: () => auth() }))
vi.mock('../(auth)/signin/actions', () => ({ signIn: vi.fn(), signUp: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }))

import SignInPage from '../(auth)/signin/page'

beforeEach(() => {
  auth.mockReset()
  redirect.mockClear()
})

describe('the sign-in screen for someone who is already signed in', () => {
  // Nothing to sign in to: on to the library, or to the page the link was
  // carrying them to.
  it('sends them to the library, or to the page they were headed for', async () => {
    auth.mockResolvedValue({ user: { email: 'reader@example.com' } })
    await expect(SignInPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(Redirected)
    expect(redirect).toHaveBeenLastCalledWith('/library')

    await expect(
      SignInPage({ searchParams: Promise.resolve({ callbackUrl: '/store/book/12' }) }),
    ).rejects.toThrow(Redirected)
    expect(redirect).toHaveBeenLastCalledWith('/store/book/12')
  })
})
