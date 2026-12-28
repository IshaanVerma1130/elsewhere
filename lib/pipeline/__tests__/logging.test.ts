import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LogEvent } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const make = (b: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => { sink.events.push({ ...b, ...e }) },
    child: (x: Partial<LogEvent>) => make({ ...b, ...x }),
  })
  return { getLogger: () => make() }
})

beforeEach(() => { sink.events.length = 0 })

describe('auth logging', () => {
  it('records a denied sign-in at warn level', async () => {
    // Import the module under test lazily so the mock is installed first.
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('stranger@example.com', false)
    const denied = sink.events.find((e) => e.event === 'auth.signin.denied')
    expect(denied).toBeDefined()
    expect(denied!.level).toBe('warn')
    expect(denied!.email).toBe('stranger@example.com')
  })

  it('records an allowed sign-in at info level', async () => {
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('owner@example.com', true)
    expect(sink.events.find((e) => e.event === 'auth.signin.succeeded')?.level).toBe('info')
  })

  it('carries userId on a succeeded sign-in, so it joins to other events', async () => {
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('owner@example.com', true, 'user-42')
    const succeeded = sink.events.find((e) => e.event === 'auth.signin.succeeded')
    expect(succeeded!.userId).toBe('user-42')
  })

  it('never fabricates a userId on a denied sign-in', async () => {
    // There is no user record to join to on the denied path.
    const { logSignInDecision } = await import('@/lib/auth-events')
    logSignInDecision('stranger@example.com', false)
    const denied = sink.events.find((e) => e.event === 'auth.signin.denied')
    expect(denied).not.toHaveProperty('userId')
  })
})
