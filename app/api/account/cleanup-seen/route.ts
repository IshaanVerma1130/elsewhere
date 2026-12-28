import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { markCleanupSeen } from '@/lib/billing/cleanup-notice'

/** The library banner about a cleanup was dismissed. Touches only the caller's own row. */
export const POST = withRoute('account.cleanup.seen', async () => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  await markCleanupSeen(userId)
  return new NextResponse(null, { status: 204 })
})
