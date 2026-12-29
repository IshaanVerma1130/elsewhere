import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import {
  setDeviceHome,
  moveHomeToDevice,
  deleteUnreferenced,
  NotDeviceError,
  NotCloudError,
  MoveIncompleteError,
} from '@/lib/storage/home'
import { ReservationBusyError, WrongDeviceError, MovingError } from '@/lib/storage/errors'

type Ctx = { params: Promise<{ id: string }> }

/** Same bound the reservation route holds x-device-id to. */
const MAX_DEVICE_ID = 64
/** setDeviceHome truncates to this; bounded here too so a pathological body isn't parsed for nothing. */
const MAX_DEVICE_LABEL_INPUT = 500

async function user(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

// `move: true` is a move off the cloud (Part 4, moveHomeToDevice); without
// it this sets a device as a book's home the ordinary way (claim, reset, or
// a restore's takeover).
export const POST = withRoute('books.home.set', async (request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params

  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const body = parsed as {
    to?: unknown; deviceId?: unknown; label?: unknown; reset?: unknown; move?: unknown; takeover?: unknown
    verified?: unknown
  }
  // Trimmed the same way the rendition route trims x-device-id: a value
  // that is only whitespace must not pass as "present" and reach
  // setDeviceHome's claim logic as a technically-non-empty but meaningless id.
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''

  if (
    body.to !== 'device' ||
    deviceId.length === 0 ||
    deviceId.length > MAX_DEVICE_ID ||
    typeof body.label !== 'string' ||
    body.label.length === 0 ||
    body.label.length > MAX_DEVICE_LABEL_INPUT
  ) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const reset = body.reset === true
  const move = body.move === true
  // Part 5 final review, C1: a restore's claim on a book homed elsewhere -
  // takes the home and keeps every rendition row (setDeviceHome). It means
  // something different from a reset (which deletes rows) and from a move
  // (which flips a cloud book), so asking for two at once is refused.
  const takeover = body.takeover === true
  if (Number(reset) + Number(move) + Number(takeover) > 1) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  // Part 4 I1: every rendition the client vouches for holding, right now -
  // read only when move is set (setDeviceHome's plain claim/reset path
  // never touches it). Malformed entries are dropped rather than 400ed: a
  // list that is too short only means moveHomeToDevice answers 409
  // 'incomplete' with more rows missing than intended, never that a row it
  // shouldn't have is wrongly counted as verified.
  const verified = Array.isArray(body.verified)
    ? body.verified.filter(
        (v): v is { chunkId: string; providerId: string; voiceId: string } =>
          !!v &&
          typeof v === 'object' &&
          typeof (v as { chunkId?: unknown }).chunkId === 'string' &&
          typeof (v as { providerId?: unknown }).providerId === 'string' &&
          typeof (v as { voiceId?: unknown }).voiceId === 'string',
      )
    : []

  try {
    if (move) {
      const keys = await moveHomeToDevice(userId, id, { id: deviceId, label: body.label }, verified)
      // After the commit: the rows moveHomeToDevice just cleared no longer
      // point at these keys, so a failed unlink leaves an orphan for the
      // sweep, never a row pointing at nothing.
      await deleteUnreferenced(userId, keys)
    } else {
      await setDeviceHome(userId, id, { id: deviceId, label: body.label }, { reset, takeover })
    }
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // The book is a cloud book: the caller wanted to establish a device home
    // the ordinary way and cannot here - move: true is the way off the cloud.
    if (err instanceof NotDeviceError) return NextResponse.json({ error: 'not-device' }, { status: 409 })
    // move: true on a book that isn't cloud-home - nothing to move off.
    if (err instanceof NotCloudError) return NextResponse.json({ error: 'not-cloud' }, { status: 409 })
    if (err instanceof WrongDeviceError) return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
    // P5-1: this device's own live move-to-cloud reservation - distinct
    // from the plain 'busy' a reservation held by ANOTHER device answers,
    // so the runner (browser-runner.ts's ensureHome) can map it straight to
    // the 'moving' blocked reason rather than a generic error.
    if (err instanceof MovingError) return NextResponse.json({ error: 'moving' }, { status: 409 })
    if (err instanceof ReservationBusyError) return NextResponse.json({ error: 'busy' }, { status: 409 })
    // I1: the client's own verification, at the server's own re-check -
    // never partially applied.
    if (err instanceof MoveIncompleteError) {
      return NextResponse.json({ error: 'incomplete', missing: err.missing }, { status: 409 })
    }
    throw err
  }
})
