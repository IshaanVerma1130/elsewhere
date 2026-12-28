import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { paddlePublicConfig } from '@/lib/billing/config'
import { PADDLE_CALL_MS, changePlan, previewPlanChange, within } from '@/lib/billing/paddle-api'

export const dynamic = 'force-dynamic'

type Target = { subscriptionId: string; priceId: string; to: 'month' | 'year' }

/**
 * Which switch this account can make right now, from its own row: the other
 * interval's price, and only while the subscription is active with nothing
 * scheduled. A scheduled cancel is taken back first (the page says so); a
 * past-due or paused one cannot be changed at Paddle at all. The target is
 * never read from the request, so the browser cannot name a price.
 */
async function targetFor(userId: string): Promise<Target | NextResponse> {
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
  if (!row) return NextResponse.json({ error: 'no subscription' }, { status: 404 })
  const prices = paddlePublicConfig()?.prices
  if (!prices) return NextResponse.json({ error: 'billing is off' }, { status: 409 })
  if (row.status !== 'active' || row.scheduledChangeAction) {
    return NextResponse.json({ error: 'This membership cannot be switched right now.' }, { status: 409 })
  }
  const to = row.interval === 'year' ? 'month' : 'year'
  return { subscriptionId: row.providerSubscriptionId, priceId: to === 'year' ? prices.yearly : prices.monthly, to }
}

async function signedIn(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

const errorOf = (err: unknown) => (err instanceof Error ? { name: err.name, message: err.message } : undefined)

/** What switching would cost or credit, as Paddle calculates it. Nothing changes. */
export const GET = withRoute('billing.plan.preview', async (_request: Request, _ctx, log) => {
  const userId = await signedIn()
  if (userId instanceof NextResponse) return userId
  const target = await targetFor(userId)
  if (target instanceof NextResponse) return target
  try {
    const preview = await within(previewPlanChange(target.subscriptionId, target.priceId), PADDLE_CALL_MS)
    return NextResponse.json({ to: target.to, ...preview })
  } catch (err) {
    log.log({ level: 'error', event: 'http.request.failed', route: 'billing.plan.preview', err: errorOf(err) })
    return NextResponse.json({ error: 'Could not work out the change just now. Try again.' }, { status: 502 })
  }
})

/**
 * Switches the subscription to the other interval. Our row follows from
 * Paddle's `subscription.updated` webhook, not from this answer.
 */
export const POST = withRoute('billing.plan.change', async (_request: Request, _ctx, log) => {
  const userId = await signedIn()
  if (userId instanceof NextResponse) return userId
  const target = await targetFor(userId)
  if (target instanceof NextResponse) return target
  try {
    // Paddle collects the card before it answers, so allow longer than a read.
    await within(changePlan(target.subscriptionId, target.priceId), PADDLE_CALL_MS * 3)
    return NextResponse.json({ ok: true, to: target.to })
  } catch (err) {
    log.log({ level: 'error', event: 'http.request.failed', route: 'billing.plan.change', err: errorOf(err) })
    // A slow answer may still have landed, so promise nothing about the plan either way.
    return NextResponse.json({ error: 'Could not confirm the switch. Refresh to see which plan you are on.' }, { status: 502 })
  }
})
