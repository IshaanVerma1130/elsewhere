import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { PADDLE_CALL_MS, resumeSubscription, within } from '@/lib/billing/paddle-api'

export const dynamic = 'force-dynamic'

/**
 * Takes back a cancel the member scheduled, so the subscription renews as
 * before. The subscription is the one on this user's own row. Our row
 * follows from Paddle's `subscription.updated` webhook, not from this
 * answer: the browser's word never changes what an account is.
 */
export const POST = withRoute('billing.resume', async (_request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  try {
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
    if (!row) return NextResponse.json({ error: 'no subscription' }, { status: 404 })
    if (row.status !== 'active' || row.scheduledChangeAction !== 'cancel') {
      return NextResponse.json({ error: 'nothing to resume' }, { status: 409 })
    }
    await within(resumeSubscription(row.providerSubscriptionId), PADDLE_CALL_MS)
    return NextResponse.json({ ok: true })
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'billing.resume',
      err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
    })
    return NextResponse.json({ error: 'Could not keep your membership just now. Try again.' }, { status: 502 })
  }
})
