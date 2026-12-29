import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, lt } from 'drizzle-orm'
import { db } from '@/lib/db'
import { sessions, users } from '@/lib/db/schema'

export const SESSION_COOKIE = 'session'
export const SESSION_DAYS = 90
const DAY_MS = 86_400_000

export type SessionUser = { id: string; name: string | null; email: string; isAdmin: boolean }

/** Only the hash is stored, so a copy of the database holds nothing that signs anyone in. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Starts a session and returns the token for the cookie. Expired sessions are cleared here, so nothing has to be scheduled. */
export async function createSession(userId: string, now = new Date()): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url')
  const expires = new Date(now.getTime() + SESSION_DAYS * DAY_MS)
  await db.delete(sessions).where(lt(sessions.expires, now))
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expires })
  return { token, expires }
}

export async function sessionUser(token: string | undefined, now = new Date()): Promise<SessionUser | null> {
  if (!token) return null
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email, isAdmin: users.isAdmin })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expires, now)))
    .limit(1)
  return row ?? null
}

export async function endSession(token: string | undefined): Promise<void> {
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))
}
