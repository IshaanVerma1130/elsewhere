import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

const url = process.env.DATABASE_URL
if (!url) {
  throw new Error(
    'DATABASE_URL is not set. Point it at Supabase Postgres or a self-hosted Postgres instance.',
  )
}

// Vercel runs each invocation as its own instance with its own pool, so the
// connection URL must point at a transaction pooler (Supabase: port 6543)
// rather than the database directly. pgBouncer in transaction mode cannot
// carry prepared statements, which postgres.js uses by default - hence
// `prepare: false`. Both halves are required; either alone fails under
// concurrency, not in development. `max: 1` when pooled is deliberate: the
// pooler is already doing the pooling, and a per-instance pool on top of it
// multiplies connections for no gain. The Pi and local dev connect directly
// and keep a real pool of five.
//
// Detection is by parsed port rather than a regex on the raw string: a
// regex anchored on `:6543/` is fooled by a query string that happens to
// contain that substring (a false positive) and misses a pooler URL with no
// trailing path segment (a false negative). `DATABASE_POOLED=true` is an
// explicit override for a pooler that, unusually, doesn't run on 6543.
export function isPooledConnection(connectionUrl: string, override?: string): boolean {
  if (override === 'true') return true
  try {
    return new URL(connectionUrl).port === '6543'
  } catch {
    return false
  }
}

const pooled = isPooledConnection(url, process.env.DATABASE_POOLED)

function connect() {
  return postgres(url!, {
    max: pooled ? 1 : 5,
    prepare: !pooled,
  })
}

// `next dev` re-evaluates this module on every hot reload, and each
// evaluation used to open a fresh pool of five without closing the last.
// One long dev session held 90 of Postgres's 100 connections, and the test
// suite then failed 105 tests with "too many clients already". So in
// development the client is kept on globalThis, which survives a reload.
//
// Development only, and deliberately not `!== 'production'`: vitest runs
// as 'test' and gets a client per file as before, and production - a
// serverless instance or the Pi - evaluates this module once per process
// anyway. Keyed on the URL so that editing DATABASE_URL in .env, which
// next dev reloads without restarting, connects to the new database
// rather than quietly reusing the old one.
type Cached = { key: string; client: ReturnType<typeof postgres> }
const globalForDb = globalThis as unknown as { pgClient?: Cached }

function devClient() {
  const key = `${url}|${pooled}`
  const cached = globalForDb.pgClient
  if (cached?.key === key) return cached.client
  // A client for a URL no longer in use: let its in-flight queries finish,
  // then close it, rather than leaking it the way reloads used to.
  void cached?.client.end({ timeout: 5 })
  const client = connect()
  globalForDb.pgClient = { key, client }
  return client
}

const client = process.env.NODE_ENV === 'development' ? devClient() : connect()

export const db = drizzle(client, { schema })
export { schema }
