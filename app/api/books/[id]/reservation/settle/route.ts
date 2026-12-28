import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { settleReservation, IncompleteError, NoReservationError } from '@/lib/storage/quota'
import { WrongDeviceError } from '@/lib/storage/errors'

type Ctx = { params: Promise<{ id: string }> }

/** Same bound the reservation route holds x-device-id to. */
const MAX_DEVICE_ID = 64

async function user(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export const POST = withRoute('books.reservation.settle', async (request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  // A (residual review): settle is device-scoped defence in depth - the
  // queue's own runEnded signal is now cloud-mode-only, but a settle
  // reaching this route for a reservation held by a DIFFERENT device must
  // still be refused here, not just trusted not to happen.
  const deviceId = request.headers.get('x-device-id')?.trim()
  if (!deviceId || deviceId.length > MAX_DEVICE_ID) {
    return NextResponse.json({ error: 'x-device-id is required' }, { status: 400 })
  }
  try {
    await settleReservation(userId, id, deviceId)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof IncompleteError) {
      return NextResponse.json({ error: 'incomplete', missing: err.missing }, { status: 409 })
    }
    if (err instanceof NoReservationError) {
      return NextResponse.json({ error: 'no-reservation' }, { status: 409 })
    }
    if (err instanceof WrongDeviceError) {
      return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
    }
    throw err
  }
})
