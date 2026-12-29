// Sets a new password for an account and signs it out everywhere.
//
//   docker compose exec app node scripts/reset-password.mjs you@example.com
//
// Prints the new password. Change it in Account after signing in.
import { randomBytes, scryptSync } from 'node:crypto'
import postgres from 'postgres'

const email = process.argv[2]?.trim().toLowerCase()
if (!email || !process.env.DATABASE_URL) {
  console.error('Usage: DATABASE_URL=... node scripts/reset-password.mjs <email>')
  process.exit(2)
}
// The format lib/auth/password.ts reads.
const [N, r, p] = [32768, 8, 3]
const password = randomBytes(12).toString('base64url')
const salt = randomBytes(16)
const key = scryptSync(password, salt, 32, { N, r, p, maxmem: 128 * 1024 * 1024 })
const hash = ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$')

const sql = postgres(process.env.DATABASE_URL, { max: 1 })
try {
  const [user] = await sql`update "user" set password_hash = ${hash} where email = ${email} returning id`
  if (!user) {
    console.error(`No account for ${email}`)
    process.exitCode = 1
  } else {
    await sql`delete from session where user_id = ${user.id}`
    console.log(`New password for ${email}: ${password}`)
  }
} finally {
  await sql.end()
}
