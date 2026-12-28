import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { PADDLE_CALL_MS, getPortalLink, within, type PortalAction } from '@/lib/billing/paddle-api'

const ACTIONS: readonly PortalAction[] = ['overview', 'update_payment_method', 'cancel']

export const dynamic = 'force-dynamic'

/**
 * Mints a Paddle-hosted portal session for the signed-in account: payment
 * method, cancel, invoices. The customer id comes from this user's own
 * subscription row, never from the request, so no one can open another
 * buyer's portal. No row is a 404. The body may name where in the portal to
 * land (`{ action }`); with none it is the front page.
 */
export const POST = withRoute('billing.portal', async (request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  const body = (await request.json().catch(() => null)) as { action?: unknown } | null
  const action = body?.action ?? 'overview'
  if (!ACTIONS.includes(action as PortalAction)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })

  try {
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
    if (!row) return NextResponse.json({ error: 'no subscription' }, { status: 404 })
    const url = await within(getPortalLink(row.providerCustomerId, row.providerSubscriptionId, action as PortalAction), PADDLE_CALL_MS)
    return NextResponse.json({ url })
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'billing.portal',
      err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
    })
    return NextResponse.json({ error: 'Could not open billing' }, { status: 500 })
  }
})
