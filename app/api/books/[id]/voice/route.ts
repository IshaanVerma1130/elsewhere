import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, MAX_VOICE_ID } from '@/lib/api/validation'
import { saveBookVoice } from '@/lib/player/voice'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ttsProviderId } from '@/lib/adapters'
import { withRoute } from '@/lib/api/with-route'

export const PUT = withRoute(
  'books.voice.put',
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

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const voiceId = String((body as { voiceId?: unknown })?.voiceId ?? '').trim()
    if (!voiceId) {
      return NextResponse.json({ error: 'voiceId is required' }, { status: 400 })
    }
    // The same cap the rendition key is built under. A value longer than a
    // storage path segment cannot name a rendition, so it cannot name the
    // book's voice either.
    if (voiceId.length > MAX_VOICE_ID) {
      return NextResponse.json({ error: 'voiceId is too long' }, { status: 400 })
    }

    try {
      // The provider comes from configuration, never the request: a client
      // must not be able to record this book against a provider the server
      // is not running, which would key its audio somewhere nothing looks.
      await saveBookVoice(userId, id, ttsProviderId(process.env, voiceId), voiceId)
      return NextResponse.json({ ok: true })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.voice.put',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to save the voice' }, { status: 500 })
    }
  },
)
