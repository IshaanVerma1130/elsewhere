import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '@/lib/db'
import { rateLimits } from '@/lib/db/schema'
import { consume } from '../index'

beforeEach(async () => {
  await db.delete(rateLimits)
})

describe('consuming a rate limit', () => {
  it('allows up to the limit and refuses after it', async () => {
    const key = `test:${crypto.randomUUID()}`
    expect((await consume(key, 2, 60)).allowed).toBe(true)
    expect((await consume(key, 2, 60)).allowed).toBe(true)
    const third = await consume(key, 2, 60)
    expect(third.allowed).toBe(false)
    expect(third.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('counts each key separately', async () => {
    const a = `test:${crypto.randomUUID()}`
    const b = `test:${crypto.randomUUID()}`
    await consume(a, 1, 60)
    expect((await consume(b, 1, 60)).allowed).toBe(true)
  })
})
