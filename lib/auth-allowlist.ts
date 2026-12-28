/** Why a sign-in was let through or turned away. Logged, and testable. */
export type SignInDecision =
  | { allowed: true; posture: 'open' }
  | { allowed: false; posture: 'unconfigured' }

/**
 * Whether this deployment lets a stranger in: anyone with a Google account,
 * or nobody.
 *
 * Fails CLOSED. Opening a deployment is something you say, not something
 * you omit: set ALLOW_PUBLIC_SIGNUP=true. Left unset, or set to anything
 * else, nobody can sign in, so a public instance is never what you get by
 * forgetting to configure one. A locked-out operator notices in seconds and
 * fixes it; an accidentally public one may not notice at all.
 */
export function signInDecision(
  _email: string | null | undefined,
  env: { ALLOW_PUBLIC_SIGNUP?: string },
): SignInDecision {
  // Only the exact word. A stray "false", "0" or "no" must not read as
  // permission to let the world in.
  if (env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === 'true') {
    return { allowed: true, posture: 'open' }
  }
  return { allowed: false, posture: 'unconfigured' }
}

/**
 * Whether anyone with a Google account may sign in. The sign-in page reads
 * this to say so when the server is misconfigured, instead of leaving a
 * visitor at a button that silently fails.
 */
export function signupIsOpen(env: { ALLOW_PUBLIC_SIGNUP?: string }): boolean {
  return signInDecision(null, env).allowed
}
