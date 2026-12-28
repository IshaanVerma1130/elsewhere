import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { PADDLE_CALL_MS, getInvoiceUrl, within } from '@/lib/billing/paddle-api'

export const dynamic = 'force-dynamic'

/**
 * Sends the browser to the PDF invoice of one of the signed-in account's own
 * payments. The customer is the one on this user's row; a transaction that
 * belongs to anyone else answers 404, like one that does not exist, so the
 * response never confirms another buyer's id.
 */
export const GET = withRoute(
  'billing.invoice',
  async (_request: Request, { params }: { params: Promise<{ transactionId: string }> }, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const { transactionId } = await params
    const notFound = NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!/^txn_[a-z0-9]{26}$/.test(transactionId)) return notFound

    try {
      const [row] = await db.select({ customerId: subscriptions.providerCustomerId }).from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
      if (!row) return notFound
      const url = await within(getInvoiceUrl(row.customerId, transactionId), PADDLE_CALL_MS)
      if (!url) return notFound
      // The PDF link is temporary, so the redirect must not be cached.
      return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } })
    } catch (err) {
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'billing.invoice',
        err: err instanceof Error ? { name: err.name, message: err.message } : undefined,
      })
      return NextResponse.json({ error: 'Could not open the invoice' }, { status: 502 })
    }
  },
)
