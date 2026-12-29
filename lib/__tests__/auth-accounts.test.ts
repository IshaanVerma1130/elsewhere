import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { sessions, users } from '@/lib/db/schema'
import { changePassword, checkCredentials, createAccount, signupOpen } from '@/lib/auth/accounts'
import { createSession, endSession, hashToken, sessionUser, SESSION_DAYS } from '@/lib/auth/session'

const good = { email: 'reader@example.com', password: 'a long enough one' }
const created = (r: Awaited<ReturnType<typeof createAccount>>) => {
  if ('problem' in r) throw new Error(r.problem)
  return r.userId
}

// Whether a server has any account decides what these do, so they start empty.
const clear = () => db.delete(users)
beforeEach(clear)
afterAll(clear)

describe('creating accounts', () => {
  it('lets the first person in as administrator, then nobody else while sign-up is closed', async () => {
    const first = created(await createAccount(good, false))
    expect(await createAccount({ ...good, email: 'second@example.com' }, false)).toEqual({ problem: 'signupClosed' })
    const rows = await db.select({ id: users.id, isAdmin: users.isAdmin }).from(users)
    expect(rows).toEqual([{ id: first, isAdmin: true }])
  })

  // Without the lock both see an empty table and a stranger gets an account
  // on a closed server. Inserts are held back until both have looked, or the
  // two simply finish one after the other and prove nothing.
  it('lets only one of two people racing for the first account win', async () => {
    let race!: Promise<Awaited<ReturnType<typeof createAccount>>[]>
    await db.transaction(async (tx) => {
      await tx.execute(sql`lock table "user" in share row exclusive mode`)
      race = Promise.all(['a@example.com', 'b@example.com'].map((email) => createAccount({ ...good, email }, false)))
      await new Promise((resolve) => setTimeout(resolve, 1500))
    })
    expect((await race).filter((r) => 'userId' in r)).toHaveLength(1)
  })

  it('makes later accounts ordinary, one per address however it is typed', async () => {
    created(await createAccount(good, true))
    const second = created(await createAccount({ ...good, email: 'second@example.com' }, true))
    const [row] = await db.select().from(users).where(eq(users.id, second))
    expect(row.isAdmin).toBe(false)
    expect(await createAccount({ ...good, email: ' Reader@Example.com ' }, true)).toEqual({ problem: 'emailTaken' })
  })

  it('stays closed unless ALLOW_SIGNUP says exactly true', () => {
    expect([undefined, '', '1', 'yes', 'ture'].map((v) => signupOpen({ ALLOW_SIGNUP: v }))).toEqual([false, false, false, false, false])
    expect(signupOpen({ ALLOW_SIGNUP: ' True ' })).toBe(true)
  })
})

describe('signing in', () => {
  it('accepts the right password only, and never an account without one', async () => {
    const id = created(await createAccount(good, false))
    expect(await checkCredentials('READER@example.com', good.password)).toBe(id)
    expect(await checkCredentials(good.email, 'not the password')).toBeNull()
    await db.update(users).set({ passwordHash: null }).where(eq(users.id, id))
    expect(await checkCredentials(good.email, '')).toBeNull()
  })

  it('keeps a session until it is ended or runs out, and stores only its hash', async () => {
    const id = created(await createAccount(good, false))
    const { token } = await createSession(id)
    const [row] = await db.select().from(sessions).where(eq(sessions.userId, id))
    expect(row.tokenHash).not.toBe(token)
    expect((await sessionUser(token))?.id).toBe(id)
    expect(await sessionUser(token, new Date(Date.now() + (SESSION_DAYS + 1) * 86_400_000))).toBeNull()
    await endSession(token)
    expect(await sessionUser(token)).toBeNull()
  })
})

it('changing the password needs the old one and signs out every other session', async () => {
  const id = created(await createAccount(good, false))
  const here = await createSession(id)
  const elsewhere = await createSession(id)
  expect(await changePassword(id, 'wrong', 'another long one', hashToken(here.token))).toBe('wrongPassword')
  expect(await changePassword(id, good.password, 'another long one', hashToken(here.token))).toBe('ok')
  expect(await sessionUser(here.token)).not.toBeNull()
  expect(await sessionUser(elsewhere.token)).toBeNull()
  expect(await checkCredentials(good.email, 'another long one')).toBe(id)
})
