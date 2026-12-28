import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { bookProgress } from '@/lib/pipeline/synthesize'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'
import { withRoute } from '@/lib/api/with-route'

export const GET = withRoute(
  'books.progress.get',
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
    const deployment = ttsProviderId()
    // An explicit ?voice= wins — the UI knows which voice the user picked.
    // The fallback follows the PROVIDER rather than being pinned to Gemini's
    // voice: renditions are keyed (chunkId, providerId, voiceId), so 'Kore'
    // against the kokoro provider matches nothing and reports "0 of 448".
    const voiceId =
      new URL(request.url).searchParams.get('voice') ?? defaultVoiceForProvider(deployment)
    const providerId = ttsProviderId(process.env, voiceId)

    try {
      // Reading progress makes no API call, so it must not require an API
      // key. Resolving the provider id from configuration alone keeps this
      // endpoint working for a user who has cleared theirs — previously they
      // got a 400 here and could not even see how far the book had got.
      return NextResponse.json(
        await bookProgress(userId, id, providerId, voiceId),
      )
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.progress.get',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to read progress' }, { status: 500 })
    }
  },
)
