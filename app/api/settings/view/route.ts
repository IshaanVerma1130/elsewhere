import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { isReaderView, saveDefaultView } from '@/lib/reader-view-db'

/** The view every book opens in: `{ view: 'scroll' | 'pages' }`. */
export const PUT = withRoute('settings.view.put', async (request: Request) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  let body: { view?: unknown }
  try {
    body = (await request.json()) as { view?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!isReaderView(body?.view)) {
    return NextResponse.json({ error: "view must be 'scroll' or 'pages'" }, { status: 400 })
  }
  await saveDefaultView(userId, body.view)
  return new NextResponse(null, { status: 204 })
})
