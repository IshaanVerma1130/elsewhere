import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/** OWASP's scrypt setting for 32 MB of memory. Stored with each hash, so it can be raised without breaking old ones. */
const COST = { N: 32768, r: 8, p: 3 }
const KEY_BYTES = 32

export const PASSWORD_MIN = 10
/** scrypt reads the whole input, so an unbounded one is free work for an attacker. */
export const PASSWORD_MAX = 200

function derive(password: string, salt: Buffer, cost: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, { ...cost, maxmem: 128 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    )
  })
}

/** `scrypt$N$r$p$salt$key`. scripts/reset-password.mjs writes the same format. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, COST)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$')
}

/**
 * False for a wrong password, and for an account with none. With no hash it
 * still does the work of one, so how long an answer takes does not say
 * whether an email has an account.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = (stored ?? '').split('$')
  if (scheme !== 'scrypt' || !key) {
    await derive(password, randomBytes(16), COST)
    return false
  }
  const expected = Buffer.from(key, 'base64')
  const actual = await derive(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
