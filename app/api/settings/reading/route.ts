import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, ValidationError } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { parseReadingUpdate } from '@/lib/reading-settings'
import { saveReadingSettings } from '@/lib/reading-settings-db'

export const PUT = withRoute('settings.reading.put', async (request: Request, _context, log) => {
  let userId: string
  try {
    userId = await requireUserId()
  } catch (err) {
    if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const settings = parseReadingUpdate(body)
    await saveReadingSettings(userId, settings)
    return NextResponse.json(settings)
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'settings.reading.put',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to save reading settings' }, { status: 500 })
  }
})
