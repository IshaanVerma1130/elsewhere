import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { isUnauthorized, parseApiKeyBody, ValidationError } from '@/lib/api/validation'
import { getUserKeyStatus, setUserGeminiKey } from '@/lib/keys'
import { withRoute } from '@/lib/api/with-route'

async function currentUser(): Promise<
  { ok: true; userId: string } | { ok: false; response: NextResponse }
> {
  try {
    return { ok: true, userId: await requireUserId() }
  } catch (err) {
    if (isUnauthorized(err)) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
      }
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Authentication check failed' },
        { status: 500 },
      ),
    }
  }
}

export const GET = withRoute('settings.get', async (_request: Request, _context, log) => {
  const auth = await currentUser()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await getUserKeyStatus(auth.userId))
  } catch (err) {
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'settings.get',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to read settings' }, { status: 500 })
  }
})

export const PUT = withRoute('settings.put', async (request: Request, _context, log) => {
  const auth = await currentUser()
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    const { key } = parseApiKeyBody(body)
    await setUserGeminiKey(auth.userId, key)
    return NextResponse.json(await getUserKeyStatus(auth.userId))
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    log.log({
      level: 'error',
      event: 'http.request.failed',
      route: 'settings.put',
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : undefined,
    })
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 })
  }
})
