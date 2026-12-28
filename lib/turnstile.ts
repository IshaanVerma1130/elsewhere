const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/**
 * Whether a Cloudflare Turnstile token, from the sign-in form's
 * `cf-turnstile-response` field, is genuine.
 *
 * Unset `TURNSTILE_SECRET_KEY` means no check at all, the same way an unset
 * Sentry DSN means no vendor: localhost and the Pi run without it. Once the
 * secret is set the check FAILS CLOSED - a missing token, a refusal, and
 * Cloudflare being unreachable all deny - because a challenge that lets
 * people through when it cannot be asked is not a challenge.
 */
export async function passesTurnstile(
  token: FormDataEntryValue | null,
  secret: string | undefined = process.env.TURNSTILE_SECRET_KEY,
): Promise<boolean> {
  if (!secret) return true
  if (typeof token !== 'string' || token === '') return false
  try {
    const response = await fetch(VERIFY_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) return false
    const result = (await response.json()) as { success?: boolean }
    return result.success === true
  } catch {
    return false
  }
}
