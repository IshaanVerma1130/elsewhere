import { NextResponse } from 'next/server'
import { paddleClient } from '@/lib/billing/paddle-api'
import { applyPaddleEvent } from '@/lib/billing/paddle-webhook'
import { withRoute } from '@/lib/api/with-route'

export const dynamic = 'force-dynamic'

/**
 * Paddle's webhook. Authenticated by signature, not by session: Paddle has
 * no cookie. The body is read as text and handed to the SDK unparsed, since
 * the signature covers the exact bytes. A 4xx on a bad signature and a 5xx
 * on our own failure both make Paddle retry; only a 2xx stops it, and we
 * send that only for a delivery we verified and handled.
 */
export const POST = withRoute('webhooks.paddle', async (request: Request, _ctx, log) => {
  const secret = process.env.PADDLE_WEBHOOK_SECRET?.trim()
  const signature = request.headers.get('paddle-signature')
  if (!secret) return NextResponse.json({ error: 'webhook secret not configured' }, { status: 500 })
  if (!signature) return NextResponse.json({ error: 'missing signature' }, { status: 400 })

  const rawBody = await request.text()
  let event
  try {
    event = await paddleClient().webhooks.unmarshal(rawBody, secret, signature)
  } catch {
    return NextResponse.json({ error: 'invalid signature' }, { status: 400 })
  }
  if (!event) return NextResponse.json({ error: 'unreadable event' }, { status: 400 })

  try {
    const outcome = await applyPaddleEvent(event)
    return NextResponse.json({ outcome })
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'webhooks.paddle',
      err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
    })
    return NextResponse.json({ error: 'handler failed' }, { status: 500 })
  }
})
