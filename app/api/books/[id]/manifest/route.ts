import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { bookManifest } from '@/lib/player/manifest'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider } from '@/lib/adapters/tts/voices'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'

export const GET = withRoute(
  'books.manifest.get',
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
    // An empty ?voice= must not beat the default: `|| default` rather than
    // `?? default`, because searchParams.get returns '' for `?voice=`.
    const voiceId =
      new URL(request.url).searchParams.get('voice')?.trim() ||
      defaultVoiceForProvider(deployment)
    const providerId = ttsProviderId(process.env, voiceId)

    try {
      const entries = await bookManifest(userId, id, providerId, voiceId)
      return NextResponse.json({ entries })
    } catch (err) {
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Book not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'books.manifest.get',
        bookId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to load manifest' }, { status: 500 })
    }
  },
)
