import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { deleteAccount, SubscriptionCancelError } from '@/lib/pipeline/account'
import { withRoute } from '@/lib/api/with-route'

export const DELETE = withRoute('account.delete', async (_request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  try {
    await deleteAccount(userId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof SubscriptionCancelError) {
      log.log({ level: 'error', event: 'http.request.failed', route: 'account.delete', err: { name: err.name, message: String(err.cause) } })
      return NextResponse.json(
        { error: 'We could not cancel your membership just now, so nothing was deleted. Please try again.' },
        { status: 502 },
      )
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'account.delete',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Could not delete the account' }, { status: 500 })
  }
})
