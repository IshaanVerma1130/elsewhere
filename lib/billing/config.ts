/**
 * Whether billing is switched on.
 *
 * Billing is built on Paddle, and it stays off until every one of the six
 * values below is set. Off means "billing not configured": the pricing page
 * still renders, but its Member button reads "Coming soon" and nothing opens
 * a checkout. That lets the pricing and legal pages go live first, which
 * Paddle's domain review needs.
 *
 * All six, not any: a client token with no price ids would open a checkout
 * for nothing, and an API key with no webhook secret would take payments it
 * could never hear about. An unknown PADDLE_ENV counts as unset - guessing
 * "production" from a typo would be the expensive way to be wrong.
 */
const REQUIRED = [
  'PADDLE_ENV',
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'NEXT_PUBLIC_PADDLE_CLIENT_TOKEN',
  'PADDLE_PRICE_MONTHLY',
  'PADDLE_PRICE_YEARLY',
] as const

type Env = Record<string, string | undefined>

export type PaddleEnvironment = 'sandbox' | 'production'

function environmentOf(env: Env): PaddleEnvironment | null {
  const value = env.PADDLE_ENV?.trim()
  return value === 'sandbox' || value === 'production' ? value : null
}

const has = (env: Env, name: string) => Boolean(env[name]?.trim())

export function billingConfigured(env: Env = process.env): boolean {
  return environmentOf(env) !== null && REQUIRED.every((name) => has(env, name))
}

/**
 * What the browser needs to open Paddle's checkout: the environment, the
 * client-side token and the two price ids. Nothing secret - the API key and
 * the webhook secret never leave the server. Null when billing is off.
 */
export function paddlePublicConfig(): {
  environment: PaddleEnvironment
  token: string
  prices: { monthly: string; yearly: string }
} | null {
  const env = process.env
  const environment = environmentOf(env)
  if (!environment || !billingConfigured(env)) return null
  return {
    environment,
    token: env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN!.trim(),
    prices: { monthly: env.PADDLE_PRICE_MONTHLY!.trim(), yearly: env.PADDLE_PRICE_YEARLY!.trim() },
  }
}
