import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parsePrepareBody, ValidationError } from '@/lib/api/validation'
import { prepareChunk } from '@/lib/pipeline/synthesize'
import { ttsProviderId } from '@/lib/adapters'
import { RulesNormalizer } from '@/lib/adapters/normalizer/rules'
import { NotFoundError } from '@/lib/pipeline/ingest'
import { withRoute } from '@/lib/api/with-route'

export const POST = withRoute(
  'chunks.prepare',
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

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const { id } = await params
    try {
      const { voiceId } = parsePrepareBody(body)
      const result = await prepareChunk(userId, id, ttsProviderId(process.env, voiceId),
        voiceId, { normalizer: new RulesNormalizer() })
      return NextResponse.json(result)
    } catch (err) {
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
      }
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'chunks.prepare',
        chunkId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json({ error: 'Failed to prepare chunk' }, { status: 500 })
    }
  },
)
