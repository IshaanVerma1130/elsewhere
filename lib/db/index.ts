import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

const url = process.env.DATABASE_URL
if (!url) {
  throw new Error(
    'DATABASE_URL is not set. Point it at a Postgres database.',
  )
}

function connect() {
  return postgres(url!, {
    max: 5,
  })
}

// `next dev` re-evaluates this module on every hot reload, and each
// evaluation used to open a fresh pool of five without closing the last.
// One long dev session held 90 of Postgres's 100 connections, and the test
// suite then failed 105 tests with "too many clients already". So in
// development the client is kept on globalThis, which survives a reload.
//
// Development only, and deliberately not `!== 'production'`: vitest runs
// as 'test' and gets a client per file as before, and production evaluates this module once per process
// anyway. Keyed on the URL so that editing DATABASE_URL in .env, which
// next dev reloads without restarting, connects to the new database
// rather than quietly reusing the old one.
type Cached = { key: string; client: ReturnType<typeof postgres> }
const globalForDb = globalThis as unknown as { pgClient?: Cached }

function devClient() {
  const key = url!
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
