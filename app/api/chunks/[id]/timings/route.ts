import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, MAX_VOICE_ID } from '@/lib/api/validation'
import { chunkTimings } from '@/lib/read-along/chunk-timings'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ttsProviderId } from '@/lib/adapters'
import { withRoute } from '@/lib/api/with-route'

/**
 * When each word of a passage starts, for the read-along. Fetched per
 * passage rather than carried in the manifest, which would put every
 * chunk's timings in the page payload.
 */
export const GET = withRoute(
  'chunks.timings',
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
    const voiceId = (new URL(request.url).searchParams.get('voice') ?? '').trim()
    if (!voiceId) {
      return NextResponse.json({ error: 'voice is required' }, { status: 400 })
    }
    if (voiceId.length > MAX_VOICE_ID) {
      return NextResponse.json({ error: 'voice is too long' }, { status: 400 })
    }

    try {
      const timings = await chunkTimings(userId, id, ttsProviderId(process.env, voiceId), voiceId)
      return NextResponse.json({ timings })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'chunks.timings',
        chunkId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to read the timings' }, { status: 500 })
    }
  },
)
