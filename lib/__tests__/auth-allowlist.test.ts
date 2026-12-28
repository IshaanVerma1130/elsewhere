import { describe, it, expect } from 'vitest'
import { signInDecision } from '../auth-allowlist'

describe('whether a deployment lets a stranger in', () => {
  it('lets anyone in when sign-up is declared open', () => {
    // 'TRUE ' pins the tolerant parse: case and stray spaces in a .env.
    for (const v of ['true', 'TRUE ']) {
      expect(signInDecision('anyone@example.com', { ALLOW_PUBLIC_SIGNUP: v }), v).toEqual({
        allowed: true,
        posture: 'open',
      })
    }
  })

  it('fails closed when nobody has said, or said anything but the word', () => {
    // An empty allowlist used to mean "open", so a public instance was
    // what you got by forgetting to configure one. A stray "false" or "0"
    // must not read as permission to let the world in either. A locked-out
    // operator notices in seconds.
    for (const v of [undefined, '', 'false', '0', 'no', 'yes', 'truee']) {
      expect(signInDecision('a@b.com', { ALLOW_PUBLIC_SIGNUP: v }), String(v)).toEqual({
        allowed: false,
        posture: 'unconfigured',
      })
    }
  })
})
