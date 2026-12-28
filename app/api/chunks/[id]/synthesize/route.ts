import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parseVoiceBody, ValidationError } from '@/lib/api/validation'
import { cachedRendition, renditionKey } from '@/lib/pipeline/synthesize'
import { NotFoundError } from '@/lib/pipeline/ingest'
import {
  createTtsProvider,
  getAdapters,
  ttsProviderId,
  MissingApiKeyError,
  BrowserOnlyProviderError,
} from '@/lib/adapters'
import { resolveGeminiKey } from '@/lib/keys'
import { withRoute } from '@/lib/api/with-route'

/**
 * Server-side synthesis (this route) writes bytes straight through
 * deps.storage.put inside synthesizeChunk, with no lockUserStorage, no home
 * check and no reservation - the per-book storage model (lib/storage/home.ts,
 * Task 8) does not cover it yet. Left reachable, a Gemini book (the
 * TTS_PROVIDER default) would let the server generate audio that bypasses
 * the cloud quota entirely and that a device-home book's manifest then hides
 * (storageKey is null unless audioHome is 'cloud'), so the audio it just
 * produced could never play. Deferred to whichever task wires synthesizeChunk
 * through a reservation the way storeRendition already is; until then this
 * route only replays audio that was already generated some other way.
 * Whoever wires it must also call assertCanNarrate before synthesizing and
 * recordNarration when the rendition is stored, or this path escapes the
 * monthly narration cap.
 */
class ServerSynthesisUnavailableError extends Error {
  constructor() {
    super('Server-side synthesis is not available yet for new audio.')
    this.name = 'ServerSynthesisUnavailableError'
  }
}

export const POST = withRoute(
  'chunks.synthesize',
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
      const { voiceId } = parseVoiceBody(body)
      const apiKey = await resolveGeminiKey(userId)
      const storage = getAdapters().storage
      const providerId = ttsProviderId()

      try {
        // Result discarded on purpose: this call only exists to learn
        // whether a provider COULD be built (a real key, a server-capable
        // provider) - the actual "build a provider and hand it bytes to
        // synthesize" step is exactly what the guard below refuses.
        createTtsProvider(apiKey)
      } catch (keyErr) {
        // Both reasons a provider cannot be built here are configuration
        // states, not faults: no Gemini key, or a provider that only exists in
        // the browser. Matched by type — this route is the only place that
        // resolves a rendition URL, so a plain Error for Kokoro fell into the
        // generic 500 and made already-generated audio unreachable.
        if (
          !(keyErr instanceof MissingApiKeyError) &&
          !(keyErr instanceof BrowserOnlyProviderError)
        ) {
          throw keyErr
        }
        // Serving audio that ALREADY exists costs nothing and calls nobody, so
        // a cleared key — or a browser-only provider — must not make it
        // unreachable. Only a chunk with no rendition is the genuine "add your
        // key" / "generate it in the browser" case, and that still falls
        // through to the actionable 400 below.
        const hit = await cachedRendition(userId, id, providerId, voiceId)
        if (!hit) throw keyErr
        return NextResponse.json({
          ...hit,
          url: await storage.url(renditionKey(id, providerId, voiceId)),
        })
      }

      // A valid, server-capable provider exists (createTtsProvider above did
      // not throw), so this used to call synthesizeChunk straight away.
      // Refused instead: see ServerSynthesisUnavailableError above. Already-
      // generated audio still has to load, so the cache is checked first.
      const hit = await cachedRendition(userId, id, providerId, voiceId)
      if (hit) {
        return NextResponse.json({
          ...hit,
          url: await storage.url(renditionKey(id, providerId, voiceId)),
        })
      }
      throw new ServerSynthesisUnavailableError()
    } catch (err) {
      if (err instanceof ValidationError) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err instanceof NotFoundError) {
        return NextResponse.json({ error: 'Chunk not found' }, { status: 404 })
      }
      if (err instanceof BrowserOnlyProviderError) {
        return NextResponse.json(
          {
            error:
              'This provider generates audio in your browser. ' +
              'Start synthesis from the book page; the browser uploads each finished chunk.',
          },
          { status: 400 },
        )
      }
      if (err instanceof MissingApiKeyError) {
        return NextResponse.json(
          { error: 'No Gemini API key configured. Add your own key in settings to continue.' },
          { status: 400 },
        )
      }
      if (err instanceof ServerSynthesisUnavailableError) {
        return NextResponse.json({ error: 'server-synthesis-unavailable' }, { status: 409 })
      }
      // Deliberately generic: the underlying message can be a driver or
      // filesystem error carrying a connection string or a server path, and
      // this response goes straight to the browser. The specific text is
      // still logged below for debugging. The 400 (missing key/browser-only)
      // and 409 (server synthesis unavailable) branches above stay verbatim
      // — those are actionable.
      log.log({
        level: 'error',
        event: 'http.request.failed',
        route: 'chunks.synthesize',
        chunkId: id,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
      })
      return NextResponse.json(
        { error: 'Synthesis failed. Please try again.' },
        { status: 500 },
      )
    }
  },
)
