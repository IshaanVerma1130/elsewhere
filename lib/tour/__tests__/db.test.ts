import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { markTourSeen, resetTours, tourPending } from '../db'

const ME = 'tour-me'

beforeEach(async () => {
  await db.delete(users).where(eq(users.id, ME))
  await db.insert(users).values({ id: ME, email: 'tour-me@example.com' })
})
afterAll(async () => {
  await db.delete(users).where(eq(users.id, ME))
})

describe('first-run tour state', () => {
  it('is kept per tour and per account, and Replay brings both back', async () => {
    expect(await tourPending(ME, 'library')).toBe(true)
    await markTourSeen(ME, 'library')
    expect(await tourPending(ME, 'library')).toBe(false)
    // Seeing the library's tour says nothing about the reader's.
    expect(await tourPending(ME, 'reader')).toBe(true)
    await resetTours(ME)
    expect(await tourPending(ME, 'library')).toBe(true)
  })
})
