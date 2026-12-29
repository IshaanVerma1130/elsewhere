import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { sessions, users } from '@/lib/db/schema'
import { hashPassword, verifyPassword, PASSWORD_MAX, PASSWORD_MIN } from './password'

export type SignUpProblem = 'invalidEmail' | 'passwordLength' | 'emailTaken' | 'signupClosed'

/** Any fixed number: it only has to be the same for every first sign-up. */
const FIRST_ACCOUNT_LOCK = 7_318_001

export const normalizeEmail = (raw: string) => raw.trim().toLowerCase()
export const passwordFits = (p: string) => p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX

/** True until someone has an account: the sign-in page then offers to make the first. */
export async function needsFirstAccount(): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).limit(1)
  return !row
}

/**
 * Whether people may make their own accounts once the first exists.
 *
 * Fails CLOSED: only the exact word opens it, so a typo or a forgotten
 * setting leaves a server private rather than open to strangers.
 */
export function signupOpen(env: { ALLOW_SIGNUP?: string } = process.env as { ALLOW_SIGNUP?: string }): boolean {
  return env.ALLOW_SIGNUP?.trim().toLowerCase() === 'true'
}

/**
 * Makes an account. The first one on a server is always allowed and is the
 * administrator; the lock keeps two people racing for it from both winning.
 */
export async function createAccount(
  input: { email: string; password: string },
  open: boolean = signupOpen(),
): Promise<{ userId: string } | { problem: SignUpProblem }> {
  const email = normalizeEmail(input.email)
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return { problem: 'invalidEmail' }
  if (!passwordFits(input.password)) return { problem: 'passwordLength' }
  if (!open && !(await needsFirstAccount())) return { problem: 'signupClosed' }
  const passwordHash = await hashPassword(input.password)
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${FIRST_ACCOUNT_LOCK})`)
    const [any] = await tx.select({ id: users.id }).from(users).limit(1)
    if (any && !open) return { problem: 'signupClosed' as const }
    const [row] = await tx
      .insert(users)
      .values({ email, passwordHash, isAdmin: !any })
      .onConflictDoNothing()
      .returning({ id: users.id })
    return row ? { userId: row.id } : { problem: 'emailTaken' as const }
  })
}

/** The account these credentials belong to, or null. Never says which half was wrong. */
export async function checkCredentials(email: string, password: string): Promise<string | null> {
  if (password.length > PASSWORD_MAX) return null
  const [row] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .limit(1)
  return (await verifyPassword(password, row?.passwordHash ?? null)) ? row.id : null
}

/** Changes the password and signs out every other session, which is what someone changing it after a leak needs. */
export async function changePassword(
  userId: string,
  current: string,
  next: string,
  keepSession: string | null,
): Promise<'ok' | 'wrongPassword' | 'passwordLength'> {
  if (!passwordFits(next)) return 'passwordLength'
  const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1)
  if (!row || current.length > PASSWORD_MAX || !(await verifyPassword(current, row.hash))) return 'wrongPassword'
  const passwordHash = await hashPassword(next)
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId))
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), keepSession ? ne(sessions.tokenHash, keepSession) : undefined))
  })
  return 'ok'
}
