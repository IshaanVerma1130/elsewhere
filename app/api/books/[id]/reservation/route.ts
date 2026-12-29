import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, MAX_VOICE_ID } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { ttsProviderId } from '@/lib/adapters'
import { NotFoundError } from '@/lib/pipeline/ingest'
import {
  reserve,
  cancelReservation,
  estimateRunBytes,
  QuotaError,
  ServerFullError,
  WrongHomeError,
} from '@/lib/storage/quota'
import { deleteUnreferenced } from '@/lib/storage/home'
import { ReservationBusyError, WrongDeviceError } from '@/lib/storage/errors'

type Ctx = { params: Promise<{ id: string }> }

async function user(): Promise<string | NextResponse> {
  try {
    return await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
}

export const POST = withRoute('books.reservation.create', async (request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  const deviceId = request.headers.get('x-device-id')?.trim()
  if (!deviceId || deviceId.length > 64) {
    return NextResponse.json({ error: 'x-device-id is required' }, { status: 400 })
  }

  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  // A JSON body of `null` (or any non-object) parses fine but has no
  // properties to read; without this check `body.kind` below throws a
  // TypeError that reaches the client as an opaque 500.
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return NextResponse.json({ error: 'Invalid reservation' }, { status: 400 })
  }
  const body = parsed as { kind?: unknown; bytes?: unknown; voiceId?: unknown; chapterId?: unknown }

  try {
    let bytes: number
    if (
      body.kind === 'move-to-cloud' &&
      typeof body.bytes === 'number' &&
      Number.isSafeInteger(body.bytes) &&
      body.bytes > 0
    ) {
      bytes = body.bytes
    } else if (
      body.kind === 'generate-to-cloud' &&
      typeof body.voiceId === 'string' &&
      body.voiceId.length > 0 &&
      body.voiceId.length <= MAX_VOICE_ID &&
      // chapterId is optional; when present it is bound the same as
      // voiceId (MAX_VOICE_ID, 64) - both are ids a client supplies, and
      // neither has its own dedicated limit worth inventing.
      (body.chapterId === undefined ||
        (typeof body.chapterId === 'string' && body.chapterId.length <= MAX_VOICE_ID))
    ) {
      // Computed here, never taken from the client.
      bytes = await estimateRunBytes(userId, id, body.voiceId, ttsProviderId(process.env, body.voiceId), body.chapterId as string | undefined)
      // Nothing left to generate: reserving 0 bytes would still occupy the
      // book's one reservation slot and refuse every other upload the
      // whole 7-day TTL, for a run that has nothing to do.
      if (bytes === 0) {
        return NextResponse.json({ error: 'nothing-to-generate' }, { status: 400 })
      }
    } else {
      return NextResponse.json({ error: 'Invalid reservation' }, { status: 400 })
    }
    const row = await reserve(userId, id, { kind: body.kind, bytes, deviceId })
    return NextResponse.json(row, { status: 201 })
  } catch (err) {
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (err instanceof QuotaError) {
      return NextResponse.json({ error: 'quota', needed: err.needed, free: err.free }, { status: 409 })
    }
    if (err instanceof ReservationBusyError) return NextResponse.json({ error: 'busy' }, { status: 409 })
    if (err instanceof ServerFullError) return NextResponse.json({ error: 'server-full' }, { status: 503 })
    // generate-to-cloud on a device-home book, or move-to-cloud on a book
    // that isn't one: not a 400 (the request shape is fine) and not a 404
    // (the book exists and is the caller's) - the book just isn't eligible
    // for this kind of reservation right now.
    if (err instanceof WrongHomeError) return NextResponse.json({ error: 'wrong-home' }, { status: 409 })
    // I4: move-to-cloud from a device that is not the book's own.
    if (err instanceof WrongDeviceError) return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
    throw err
  }
})

export const DELETE = withRoute('books.reservation.cancel', async (request: Request, { params }: Ctx) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params
  // P5-4: scopes a generate-to-cloud cancel to the device that opened it
  // (moveToDevice's own settle-then-move call, and a client retrying its
  // own stalled upload) - optional, since a move-to-cloud cancel stays
  // unscoped (the book's owner may cancel a move from any device) and the
  // header simply carries no weight for that kind.
  const deviceId = request.headers.get('x-device-id')?.trim() || undefined
  try {
    const keys = deviceId
      ? await cancelReservation(userId, id, { deviceId })
      : await cancelReservation(userId, id)
    // Part 4 R11b: deleteUnreferenced re-checks under its own lock rather
    // than trusting these keys are still unreferenced by the time this
    // runs - the same reason the move-to-device route calls it too.
    await deleteUnreferenced(userId, keys)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    // Unlike POST/settle, cancelReservation throws NotFoundError for
    // another user's book rather than returning []. Mapped to 404, never
    // 403 - a 403 would confirm the row exists.
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // P5-4: a generate-to-cloud reservation another device opened.
    if (err instanceof WrongDeviceError) return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
    throw err
  }
})
