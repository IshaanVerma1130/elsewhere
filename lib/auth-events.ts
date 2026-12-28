import { getLogger } from '@/lib/log'

/**
 * Records the allowlist decision. Extracted so it is testable without NextAuth.
 *
 * `userId` is only ever set on the succeeded path — a denied sign-in has no
 * user record to join to. Carrying it lets auth.signin.succeeded join to
 * every other event that carries userId, instead of being an island only
 * reachable by email.
 */
export function logSignInDecision(
  email: string | null | undefined,
  allowed: boolean,
  userId?: string,
  /** Which rule decided: open signup, an allowlist, or neither configured. */
  posture?: string,
): void {
  getLogger().log(
    allowed
      ? {
          level: 'info',
          event: 'auth.signin.succeeded',
          email: email ?? undefined,
          userId,
          posture,
        }
      : { level: 'warn', event: 'auth.signin.denied', email: email ?? undefined, posture },
  )
}
