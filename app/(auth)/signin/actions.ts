'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createHash } from 'node:crypto'
import { startSession } from '@/lib/auth'
import { checkCredentials, createAccount, normalizeEmail } from '@/lib/auth/accounts'
import { callerKey } from '@/lib/api/with-route'
import { getLogger } from '@/lib/log'
import { safeCallbackPath } from '@/lib/nav/sign-in'
import { consume } from '@/lib/ratelimit'
import { CLASSES } from '@/lib/ratelimit/classes'

const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

function refuse(form: FormData, error: string, mode?: 'signup'): never {
  const query = new URLSearchParams({ error, callbackUrl: safeCallbackPath(field(form, 'callbackUrl')) })
  if (mode) query.set('mode', mode)
  redirect(`/signin?${query}`)
}

/**
 * Counted per address and per email: one address trying many accounts and
 * many addresses trying one are both guessing.
 */
async function tooMany(email: string): Promise<boolean> {
  const { limit, windowSeconds } = CLASSES.signin
  const { key } = callerKey(new Request('http://localhost', { headers: await headers() }), 'signin')
  const emailKey = `signin:email:${createHash('sha256').update(normalizeEmail(email)).digest('hex').slice(0, 32)}`
  const [byIp, byEmail] = await Promise.all([consume(key, limit, windowSeconds), consume(emailKey, limit, windowSeconds)])
  return !byIp.allowed || !byEmail.allowed
}

export async function signIn(form: FormData): Promise<void> {
  const email = field(form, 'email')
  if (await tooMany(email)) refuse(form, 'rateLimited')
  const userId = await checkCredentials(email, field(form, 'password'))
  if (!userId) {
    getLogger().log({ level: 'warn', event: 'auth.signin.denied' })
    refuse(form, 'credentials')
  }
  await startSession(userId)
  getLogger().log({ level: 'info', event: 'auth.signin.succeeded', userId })
  redirect(safeCallbackPath(field(form, 'callbackUrl')))
}

export async function signUp(form: FormData): Promise<void> {
  const email = field(form, 'email')
  if (await tooMany(email)) refuse(form, 'rateLimited', 'signup')
  const result = await createAccount({ email, password: field(form, 'password') })
  if ('problem' in result) refuse(form, result.problem, 'signup')
  await startSession(result.userId)
  getLogger().log({ level: 'info', event: 'auth.account.created', userId: result.userId })
  redirect(safeCallbackPath(field(form, 'callbackUrl')))
}
