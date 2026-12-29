'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { LOCALE_COOKIE, isLocale } from './config'

/** Remember the reader's language. A cookie, not an account field: it works signed out, and nothing in the schema moves. */
export async function setLocale(value: string): Promise<void> {
  if (!isLocale(value)) return
  const jar = await cookies()
  jar.set(LOCALE_COOKIE, value, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    httpOnly: false,
  })
  revalidatePath('/', 'layout')
}
