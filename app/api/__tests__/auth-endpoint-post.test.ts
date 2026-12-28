import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/auth', () => ({
  handlers: { GET: async () => new Response(), POST: async () => new Response() },
}))

const route = await import('../auth/[...nextauth]/route')

describe('the auth endpoint', () => {
  // Auth.js's handlers include a POST that starts a Google sign-in, so
  // posting to /api/auth/signin/google skipped the Turnstile check on the
  // sign-in form. Sign-in and sign-out are server actions that call Auth.js
  // directly; nothing here needs a POST, and Next answers 405 without one.
  it('takes no POST, so a sign-in cannot skip the bot check', () => {
    expect(Object.keys(route)).toEqual(['GET'])
  })
})
