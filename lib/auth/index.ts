import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { SESSION_COOKIE, createSession, endSession, sessionUser, type SessionUser } from './session'

/** Who is signed in, or null. Asked for by several components of one page, so it is read once per request. */
export const auth = cache(async (): Promise<{ user: SessionUser } | null> => {
  const user = await sessionUser((await cookies()).get(SESSION_COOKIE)?.value)
  return user ? { user } : null
})

/** Starts a session for an account whose password was just checked. */
export async function startSession(userId: string): Promise<void> {
  const { token, expires } = await createSession(userId)
  const proto = (await headers()).get('x-forwarded-proto')?.split(',')[0].trim()
  ;(await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires,
    // A server reached over plain http on a home network is a normal way to
    // run this, and a browser drops a Secure cookie there.
    secure: proto === 'https',
  })
}

export async function signOut(redirectTo = '/signin'): Promise<never> {
  const jar = await cookies()
  await endSession(jar.get(SESSION_COOKIE)?.value)
  jar.delete(SESSION_COOKIE)
  redirect(redirectTo)
}

export async function requireUserId(): Promise<string> {
  const session = await auth()
  if (!session) throw new Error('UNAUTHORIZED')
  return session.user.id
}

export async function requireUserIdOrRedirect(): Promise<string> {
  const session = await auth()
  if (!session) redirect('/signin')
  return session.user.id
}
