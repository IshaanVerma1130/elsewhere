import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, MAX_VOICE_ID } from '@/lib/api/validation'
import { storeRendition } from '@/lib/pipeline/synthesize'
import { ttsProviderId } from '@/lib/adapters'
import { MAX_RENDITION_BYTES, RenditionValidationError } from '@/lib/audio/mp3'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { NoHomeError, ReservationExceededError } from '@/lib/storage/home'
import { NoReservationError } from '@/lib/storage/quota'
import { WrongDeviceError } from '@/lib/storage/errors'
import { withRoute } from '@/lib/api/with-route'

/** Same bound the reservation route holds x-device-id to. */
const MAX_DEVICE_ID = 64
/** Matches lib/storage/home.ts's own truncation of a claimed device's label. */
const MAX_DEVICE_LABEL = 80

function storeRenditionErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof NotFoundError) {
    return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
  }
  if (err instanceof RenditionValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 })
  }
  if (err instanceof NoHomeError) return NextResponse.json({ error: 'no-home' }, { status: 409 })
  if (err instanceof WrongDeviceError) {
    return NextResponse.json({ error: 'wrong-device' }, { status: 409 })
  }
  if (err instanceof NoReservationError) {
    return NextResponse.json({ error: 'no-reservation' }, { status: 409 })
  }
  if (err instanceof ReservationExceededError) {
    return NextResponse.json({ error: 'reservation-exceeded' }, { status: 409 })
  }
  return null
}

export const POST = withRoute(
  'chunks.rendition',
  async (request: Request, { params }: { params: Promise<{ id: string }> }, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const { id } = await params
    const url = new URL(request.url)
    const voiceId = (url.searchParams.get('voice') ?? '').trim()
    const duration = Number(url.searchParams.get('duration'))
    if (!voiceId) {
      return NextResponse.json({ error: 'voice is required' }, { status: 400 })
    }
    // Same cap as prepare and parseVoiceBody. Unbounded, this became an
    // over-long path segment that failed writeFile inside storeRendition and
    // marked a healthy chunk `failed` - a client mistake recorded as a
    // synthesis failure, with the attempt counter incremented to match.
    if (voiceId.length > MAX_VOICE_ID) {
      return NextResponse.json({ error: 'voice is too long' }, { status: 400 })
    }

    const rawDeviceId = request.headers.get('x-device-id')?.trim()
    const rawDeviceLabel = request.headers.get('x-device-label')?.trim()
    const deviceLabel = rawDeviceLabel ? rawDeviceLabel.slice(0, MAX_DEVICE_LABEL) : null

    // Branch on the request's content type, not on how this deployment is
    // configured: every deployment now stores files under LOCAL_STORAGE_DIR,
    // and it is the BOOK's home and reservation - checked inside
    // storeRendition - that decide whether this write is allowed to carry
    // bytes at all. The old rule ("branch on configuration, never on content
    // type") existed only so a client could not skip uploading on a
    // deployment whose server was supposed to hold the audio; that
    // deployment-wide distinction is gone.
    if ((request.headers.get('content-type') ?? '').includes('application/json')) {
      // Required here, unlike the upload path below: an unclaimed device
      // book is claimed by whichever id storeRendition sees first, so a
      // missing or malformed header falling through as null would claim the
      // book for "no device" - a state no later request could ever match,
      // permanently stranding it as unclaimed.
      if (!rawDeviceId || rawDeviceId.length > MAX_DEVICE_ID) {
        return NextResponse.json({ error: 'x-device-id is required' }, { status: 400 })
      }
      const deviceId = rawDeviceId

      let durationMs: number
      let timings: unknown
      try {
        const parsed = (await request.json()) as { durationMs?: unknown; timings?: unknown }
        if (typeof parsed.durationMs !== 'number') {
          return NextResponse.json({ error: 'durationMs must be a number' }, { status: 400 })
        }
        durationMs = parsed.durationMs
        // Not validated here: storeRendition checks it against the chunk's
        // own text, and a bad value is dropped there, never an error.
        timings = parsed.timings
      } catch {
        return NextResponse.json({ error: 'Could not read the request body' }, { status: 400 })
      }
      try {
        const result = await storeRendition(
          userId,
          id,
          ttsProviderId(process.env, voiceId),
          voiceId,
          null,
          durationMs,
          { deviceId, deviceLabel, timings },
        )
        return NextResponse.json(result)
      } catch (err) {
        const mapped = storeRenditionErrorResponse(err)
        if (mapped) return mapped
        log.log({
          level: 'error',
          event: 'http.request.failed',
          route: 'chunks.rendition',
          chunkId: id,
          err:
            err instanceof Error
              ? { name: err.name, message: err.message, stack: err.stack }
              : undefined,
        })
        return NextResponse.json({ error: 'Failed to store audio' }, { status: 500 })
      }
    }

    // Not required on this path the way it is above: an upload's device id
    // only has to MATCH the live reservation's (storeRendition), never
    // claims anything, so a missing/malformed header just fails that match
    // as 'wrong-device' rather than silently mis-claiming a book.
    const deviceId = rawDeviceId && rawDeviceId.length > 0 && rawDeviceId.length <= MAX_DEVICE_ID
      ? rawDeviceId
      : null

    // A Content-Length that already exceeds the cap is rejected before a
    // single byte is read. This is a hint only, not the defence: it is
    // client-supplied, may be absent, and can lie — the running-total check
    // below is what actually enforces the cap.
    const declaredLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_RENDITION_BYTES) {
      return NextResponse.json({ error: 'Audio body is too large' }, { status: 413 })
    }

    if (!request.body) {
      return NextResponse.json({ error: 'Could not read the audio body' }, { status: 400 })
    }

    // Read as a stream and bail the moment the running total crosses the cap,
    // rather than calling arrayBuffer() and measuring afterwards. Vercel's own
    // 4.5MB platform cap would catch a huge body before this code ever runs
    // there, but this project also self-hosts on a Raspberry Pi, where no such
    // platform cap exists — a fully-buffered read would let an authenticated
    // client exhaust that machine's memory with one oversized POST.
    const reader = request.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.length
        if (total > MAX_RENDITION_BYTES) {
          // Stop pulling from the connection immediately; don't keep draining
          // whatever the client still has queued up behind the excess byte.
          await reader.cancel()
          return NextResponse.json({ error: 'Audio body is too large' }, { status: 413 })
        }
        chunks.push(value)
      }
    } catch {
      return NextResponse.json({ error: 'Could not read the audio body' }, { status: 400 })
    }

    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }

    // A cut connection delivers a short body: the reader above only ever
    // sees what actually arrived, so a length check against what the client
    // DECLARED it was sending is the only way to catch that before it is
    // written under a real key and trusted by playback.
    const expected = Number(request.headers.get('x-expected-bytes'))
    if (!Number.isInteger(expected) || total !== expected) {
      return NextResponse.json({ error: 'Audio body is incomplete' }, { status: 400 })
    }

    try {
      const result = await storeRendition(
        userId, id, ttsProviderId(process.env, voiceId), voiceId, bytes, duration, { deviceId, deviceLabel },
      )
      return NextResponse.json(result)
    } catch (err) {
      // Classified by type, not by matching the error message: this project
      // banned message-sniffing after it silently turned a reworded message
      // into an unintended 500. assertMp3 and storeRendition's duration check
      // both throw RenditionValidationError for exactly this case.
      const mapped = storeRenditionErrorResponse(err)
      if (mapped) return mapped
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'chunks.rendition',
        chunkId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to store audio' }, { status: 500 })
    }
  },
)
