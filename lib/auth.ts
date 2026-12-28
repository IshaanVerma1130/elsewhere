import NextAuth from 'next-auth'
import Google from 'next-auth/providers/google'
import { DrizzleAdapter } from '@auth/drizzle-adapter'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import {
  users,
  accounts,
  sessions,
  verificationTokens,
} from '@/lib/db/schema'
import { carryOverUsage } from './billing/departed'
import { signInDecision } from './auth-allowlist'
import { logSignInDecision } from './auth-events'

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  providers: [Google],
  pages: { signIn: '/signin' },
  events: {
    // Fires once, when a provider account is first linked: a new sign-up.
    async linkAccount({ user, account }) {
      if (user.id) await carryOverUsage(user.id, account.provider, account.providerAccountId)
    },
  },
  callbacks: {
    signIn({ user }) {
      const decision = signInDecision(user.email, {
        ALLOW_PUBLIC_SIGNUP: process.env.ALLOW_PUBLIC_SIGNUP,
      })
      logSignInDecision(user.email, decision.allowed, user.id, decision.posture)
      return decision.allowed
    },
    session({ session, user }) {
      session.user.id = user.id
      return session
    },
  },
})

export async function requireUserId(): Promise<string> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('UNAUTHORIZED')
  return session.user.id
}

export async function requireUserIdOrRedirect(): Promise<string> {
  const session = await auth()
  if (!session?.user?.id) redirect('/signin')
  return session.user.id
}

/**
 * For the few pages a stranger may read (the Store): the reader's id, or
 * null when signed out. Never use it to guard anything - a page that needs
 * an account calls requireUserIdOrRedirect().
 */
export async function currentUserId(): Promise<string | null> {
  return (await auth())?.user?.id ?? null
}
