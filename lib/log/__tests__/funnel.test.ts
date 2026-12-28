import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { funnelEvents, users } from '@/lib/db/schema'
import { createFunnelSink } from '../sinks/funnel'
import { funnelCounts } from '../funnel-counts'
import { FUNNEL_EVENTS } from '../funnel'

const USER = 'funnel-user'

beforeEach(async () => {
  await db.delete(users).where(eq(users.id, USER))
  await db.insert(users).values({ id: USER, email: `${USER}@example.com` })
})

afterAll(async () => {
  await db.delete(users).where(eq(users.id, USER))
})

describe('funnel events', () => {
  it('lands once-per-user events once and counts the rest per occurrence, per day', async () => {
    // The point of the funnel is "how many readers got this far", so a
    // reader who presses play ten times must be one first_play, while two
    // focus-mode entries are two. The database decides which is which (a
    // partial unique index), so a sink that inserted blindly would fail here.
    const sink = createFunnelSink()
    sink.write({ level: 'info', event: 'funnel.first_play', userId: USER, bookId: 'b1' })
    sink.write({ level: 'info', event: 'funnel.first_play', userId: USER, bookId: 'b1' })
    sink.write({ level: 'info', event: 'funnel.focus_mode_entered', userId: USER, bookId: 'b1' })
    sink.write({ level: 'info', event: 'funnel.focus_mode_entered', userId: USER, bookId: 'b1' })
    // Not funnel events, or not attributable: neither may become a row.
    sink.write({ level: 'info', event: 'tts.model.load.started', userId: USER })
    sink.write({ level: 'info', event: 'funnel.first_play' })
    await sink.flush()

    const today = (await funnelCounts(14))[0]
    expect(today.day).toBe(new Date().toISOString().slice(0, 10))
    const nonZero = Object.fromEntries(
      FUNNEL_EVENTS.map((e) => [e, today.counts[e]]).filter(([, n]) => n !== 0),
    )
    expect(nonZero).toEqual({ 'funnel.first_play': 1, 'funnel.focus_mode_entered': 2 })
    expect(await db.select().from(funnelEvents).where(eq(funnelEvents.userId, USER))).toHaveLength(3)
  })
})
