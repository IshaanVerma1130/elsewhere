import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { exportAccount } from '@/lib/pipeline/account'
import { withRoute } from '@/lib/api/with-route'

export const GET = withRoute('account.export', async (_request: Request, _ctx, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  try {
    const data = await exportAccount(userId)
    const stamp = new Date().toISOString().slice(0, 10)
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        // An attachment, not a page: this is a file to keep, and a few
        // megabytes of JSON rendered in a browser tab helps nobody.
        'content-disposition': `attachment; filename="audiobook-export-${stamp}.json"`,
      },
    })
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'account.export',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Could not build the export' }, { status: 500 })
  }
}, { limit: 'export' })
