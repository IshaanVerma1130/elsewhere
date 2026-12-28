import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, MAX_VOICE_ID } from '@/lib/api/validation'
import { ttsProviderId } from '@/lib/adapters'
import { withRoute } from '@/lib/api/with-route'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { deleteBookAudio, deleteUnreferenced, NotCloudError, NotDeviceError } from '@/lib/storage/home'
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

// "Delete audio": keeps the book, clears its renditions and, once none is
// left, sets audio_home back to null - the state of a book never generated.
// Settings (Task 16D) calls it bare: every voice of a cloud book. The
// Studio's "Manage audio" adds `?home=device` (with x-device-id, the
// browser holding it) for a device book, and `?voice=` for one voice.
// Thin by design (the CLAUDE.md rule): the transaction, the ownership
// check and every refusal live in deleteBookAudio (lib/storage/home.ts);
// this maps its errors to responses.
export const DELETE = withRoute('books.audio.delete', async (request: Request, { params }: Ctx, log) => {
  const userId = await user()
  if (typeof userId !== 'string') return userId
  const { id } = await params

  const url = new URL(request.url)
  const homeParam = url.searchParams.get('home') ?? 'cloud'
  const voiceId = url.searchParams.get('voice')
  const deviceId = request.headers.get('x-device-id')?.trim() || undefined
  if (homeParam !== 'cloud' && homeParam !== 'device') {
    return NextResponse.json({ error: 'Invalid home' }, { status: 400 })
  }
  if (voiceId !== null && (voiceId.length === 0 || voiceId.length > MAX_VOICE_ID)) {
    return NextResponse.json({ error: 'Invalid voice' }, { status: 400 })
  }
  if (homeParam === 'device' && (!deviceId || deviceId.length > 64)) {
    return NextResponse.json({ error: 'x-device-id is required' }, { status: 400 })
  }

  let keys: string[]
  try {
    keys = await deleteBookAudio(userId, id, {
      home: homeParam,
      deviceId,
      voice: voiceId ? { providerId: ttsProviderId(process.env, voiceId), voiceId } : undefined,
    })
  } catch (err) {
    // Scoped by userId inside deleteBookAudio: another user's book answers
    // 404, never 403 - a 403 would confirm the row exists.
    if (err instanceof NotFoundError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // The book's home is not the one the caller saw (its list was stale):
    // nothing is deleted and the caller refreshes.
    if (err instanceof NotCloudError) return NextResponse.json({ error: 'not-cloud' }, { status: 409 })
    if (err instanceof NotDeviceError) return NextResponse.json({ error: 'not-device' }, { status: 409 })
    // A device book asked to be deleted from a browser that is not its home.
    if (err instanceof WrongDeviceError) return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
    if (err instanceof ReservationBusyError) return NextResponse.json({ error: 'busy' }, { status: 409 })
    throw err
  }
  // After the commit, same two-step as moveHomeToDevice's own caller: the
  // rows no longer point at these keys, so a failed unlink leaves an orphan
  // for the sweep, never a row pointing at nothing. The delete has already
  // happened, so a failure here is logged and the answer is still 204 - a
  // 500 would tell the reader it failed and skip clearing local copies.
  try {
    await deleteUnreferenced(userId, keys)
  } catch (err) {
    log.log({
      level: 'warn',
      event: 'books.audio.unlink_failed',
      route: 'books.audio.delete',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
  }
  return new NextResponse(null, { status: 204 })
})
