import path from 'node:path'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

/** Any fixed number: it only has to be the same in every process. */
const MIGRATION_LOCK = 7_318_002

/** Applies whatever migrations in drizzle/ this database does not have yet. A failure stops the server from starting. */
export async function migrateDatabase(): Promise<void> {
  // One connection of its own: the lock belongs to the session that took it.
  const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
  try {
    await client`select pg_advisory_lock(${MIGRATION_LOCK})`
    await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), 'drizzle') })
  } finally {
    await client.end()
  }
}
