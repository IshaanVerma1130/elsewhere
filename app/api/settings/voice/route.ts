import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { isDefaultableVoice, saveDefaultVoice } from '@/lib/player/default-voice'

/** The voice new books start in: `{ voiceId }`, one the browser catalogue offers. */
export const PUT = withRoute('settings.voice.put', async (request: Request) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }
  let body: { voiceId?: unknown }
  try {
    body = (await request.json()) as { voiceId?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (typeof body?.voiceId !== 'string' || !isDefaultableVoice(body.voiceId)) {
    return NextResponse.json({ error: 'voiceId must be one of the offered voices' }, { status: 400 })
  }
  await saveDefaultVoice(userId, body.voiceId)
  return NextResponse.json({ voiceId: body.voiceId })
})
