'use server'

import { cookies } from 'next/headers'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { changePassword } from '@/lib/auth/accounts'
import { SESSION_COOKIE, hashToken } from '@/lib/auth/session'
import { consume } from '@/lib/ratelimit'
import { CLASSES } from '@/lib/ratelimit/classes'

export type PasswordResult = 'ok' | 'wrongPassword' | 'passwordLength' | 'rateLimited' | null

export async function updatePassword(_previous: PasswordResult, form: FormData): Promise<PasswordResult> {
  const userId = await requireUserIdOrRedirect()
  const { limit, windowSeconds } = CLASSES.signin
  if (!(await consume(`signin:user:${userId}`, limit, windowSeconds)).allowed) return 'rateLimited'
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  return changePassword(
    userId,
    String(form.get('current') ?? ''),
    String(form.get('next') ?? ''),
    token ? hashToken(token) : null,
  )
}
