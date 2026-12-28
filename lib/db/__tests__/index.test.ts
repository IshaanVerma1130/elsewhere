import { describe, it, expect, vi, afterEach } from 'vitest'
import { isPooledConnection } from '../index'

// Regression coverage for the transaction-pooler detection. A silently wrong
// answer here doesn't fail locally (port 5432, direct) - it fails under real
// Vercel concurrency as an intermittent "prepared statement already exists",
// which is exactly the kind of bug that goes unnoticed until production.
describe('isPooledConnection', () => {
  it('treats a direct local connection as unpooled', () => {
    expect(isPooledConnection('postgres://postgres:postgres@localhost:5432/audiobook')).toBe(false)
  })

  it('treats a port-6543 pooler URL as pooled', () => {
    expect(
      isPooledConnection('postgres://user:pass@aws-0-us-east-1.pooler.supabase.com:6543/postgres'),
    ).toBe(true)
  })

  it('is not fooled by a query string that merely contains ":6543/"', () => {
    // A naive regex on the raw string (`/:6543\//`) matches this, wrongly
    // forcing max:1 and prepare:false on a direct, unpooled connection.
    expect(
      isPooledConnection('postgres://user:pass@host:5432/db?redirect=https://other:6543/path'),
    ).toBe(false)
  })

  it('detects a pooler URL with no trailing database path', () => {
    // A naive regex anchored on `:6543/` misses this - no trailing slash
    // after the port - and would leave the connection unpooled by mistake.
    expect(isPooledConnection('postgres://user:pass@host:6543')).toBe(true)
  })

  it('honours the DATABASE_POOLED escape hatch regardless of port', () => {
    expect(isPooledConnection('postgres://user:pass@host:5432/db', 'true')).toBe(true)
  })
})

describe('the client under next dev', () => {
  afterEach(async () => {
    vi.unstubAllEnvs()
    const g = globalThis as unknown as { pgClient?: { client: { end(): Promise<void> } } }
    await g.pgClient?.client.end()
    delete g.pgClient
  })

  // Regression: every hot reload re-evaluated lib/db and opened a new pool
  // of five without closing the last. One long `next dev` held 90 of the
  // database's 100 connections and the suite failed 105 tests with "too
  // many clients already". A reload is a fresh evaluation of the module,
  // which is what resetModules gives us here.
  it('reuses one pool across reloads instead of opening another', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.resetModules()
    const first = await import('../index')
    vi.resetModules()
    const second = await import('../index')
    expect(second.db.$client).toBe(first.db.$client)
  })
})
