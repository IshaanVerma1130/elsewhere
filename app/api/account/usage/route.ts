import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { accountUsage } from '@/lib/billing/usage'
import { withRoute } from '@/lib/api/with-route'

export const GET = withRoute('account.usage', async (_request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  try {
    return NextResponse.json(await accountUsage(userId))
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'account.usage',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Could not read usage' }, { status: 500 })
  }
})
