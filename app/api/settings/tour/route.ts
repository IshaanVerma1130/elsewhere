import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { markTourSeen, resetTours, TOUR_NAMES, type TourName } from '@/lib/tour/db'

async function user(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

/** A tour was finished or skipped: `{ tour: TourName }`. */
export const POST = withRoute('settings.tour.seen', async (request: Request) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  let body: { tour?: unknown }
  try {
    body = (await request.json()) as { tour?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (typeof body?.tour !== 'string' || !TOUR_NAMES.includes(body.tour as TourName)) {
    return NextResponse.json({ error: `tour must be one of ${TOUR_NAMES.join(', ')}` }, { status: 400 })
  }
  await markTourSeen(userId, body.tour as TourName)
  return new NextResponse(null, { status: 204 })
})

/** "Replay tour": show them all again. */
export const DELETE = withRoute('settings.tour.reset', async () => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  await resetTours(userId)
  return new NextResponse(null, { status: 204 })
})
