import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { auth, requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { PADDLE_CALL_MS, getPayments, within } from '@/lib/billing/paddle-api'
import { REFUND_REASON_MAX, refundRequestMail } from '@/lib/billing/refund-request'
import { sendFeedbackMail } from '@/lib/feedback/send'
import { LEGAL } from '@/lib/legal'

export const dynamic = 'force-dynamic'

/**
 * A member's refund request, mailed to the operator. It asks for nothing the
 * policy does not already allow and changes nothing at Paddle: the refund is
 * made by hand, and the webhook ends the membership when it is approved. The
 * subscription and customer come from this user's own row, never from the
 * request. A Paddle that does not answer does not stop the request; the
 * mail says the payments could not be read. The text is never logged: it is
 * the member's, and the mail is its record.
 */
export const POST = withRoute(
  'billing.refund-request',
  async (request: Request, _ctx, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null
    const reason = typeof body?.reason === 'string' ? body.reason : ''
    if (reason.length > REFUND_REASON_MAX) {
      return NextResponse.json({ error: `Keep it under ${REFUND_REASON_MAX} characters` }, { status: 400 })
    }

    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) return NextResponse.json({ error: 'Requests are not set up on this server' }, { status: 503 })

    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
    if (!row) return NextResponse.json({ error: 'no subscription' }, { status: 404 })

    const email = (await auth())?.user?.email
    if (!email) return NextResponse.json({ error: 'Your account has no email to answer' }, { status: 400 })

    const payments = await within(getPayments(row.providerCustomerId, 12), PADDLE_CALL_MS).catch(() => null)
    const mail = refundRequestMail({
      userId,
      email,
      subscriptionId: row.providerSubscriptionId,
      customerId: row.providerCustomerId,
      status: row.status,
      interval: row.interval,
      payments,
      reason,
      now: new Date(),
    })
    try {
      await sendFeedbackMail({ to: LEGAL.email, replyTo: email, subject: mail.subject, text: mail.text, attachments: [] }, apiKey)
    } catch (err) {
      log.log({
        level: 'error',
        event: 'billing.refund_request.send_failed',
        userId,
        err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
      })
      return NextResponse.json({ error: `Could not send your request. Write to ${LEGAL.email} instead.` }, { status: 502 })
    }
    log.log({ level: 'info', event: 'billing.refund_request.sent', userId })
    return NextResponse.json({ ok: true })
  },
  { limit: 'feedback' },
)
