import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { LogEvent, LogSink } from '@/lib/log/types'

const sink = vi.hoisted(() => ({ events: [] as LogEvent[] }))
vi.mock('@/lib/log', () => {
  const s: LogSink = { name: 'test', write: (e) => { sink.events.push(e) } }
  const make = (bindings: Partial<LogEvent> = {}) => ({
    log: (e: LogEvent) => s.write({ ...bindings, ...e }),
    child: (b: Partial<LogEvent>) => make({ ...bindings, ...b }),
  })
  return { getLogger: () => make() }
})

import { onRequestError } from '../instrumentation'

beforeEach(() => {
  sink.events.length = 0
})

// This is the backstop for the incident the whole build was commissioned
// over: a stale node_modules/.cache made every /api/auth/* route 500 with
// nothing recorded, because that route is deliberately allowlisted out of
// withRoute (NextAuth owns its own handlers) and logSignInDecision never
// runs if the module fails to load first. onRequestError is the only thing
// standing between that failure mode and total silence.
describe('instrumentation onRequestError', () => {
  it('logs an error from a route that withRoute never wrapped', async () => {
    const err = new Error('Cannot find module ./611.js')
    await onRequestError(
      err,
      { path: '/api/auth/session', method: 'GET', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/api/auth/[...nextauth]',
        routeType: 'route',
        revalidateReason: undefined,
      },
    )

    const logged = sink.events.find((e) => e.event === 'http.request.failed')
    expect(logged).toBeDefined()
    expect(logged!.level).toBe('error')
    expect(logged!.route).toBe('/api/auth/[...nextauth]')
    expect(logged!.routeType).toBe('route')
    expect(logged!.method).toBe('GET')
    expect(logged!.err).toEqual(
      expect.objectContaining({ name: 'Error', message: 'Cannot find module ./611.js' }),
    )
  })

  it('also catches a render-time failure, not just route failures', async () => {
    await onRequestError(
      new Error('RSC render exploded'),
      { path: '/library', method: 'GET', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/library',
        routeType: 'render',
        revalidateReason: undefined,
      },
    )

    const logged = sink.events.find((e) => e.event === 'http.request.failed')
    expect(logged?.routeType).toBe('render')
  })

  it('never throws on a non-Error value', async () => {
    await expect(
      onRequestError(
        'a thrown string, not an Error',
        { path: '/api/x', method: 'POST', headers: {} },
        {
          routerKind: 'App Router',
          routePath: '/api/x',
          routeType: 'route',
          revalidateReason: undefined,
        },
      ),
    ).resolves.toBeUndefined()

    const logged = sink.events.find((e) => e.event === 'http.request.failed')
    expect(logged!.err).toEqual({ name: 'NonError', message: 'a thrown string, not an Error' })
  })
})

describe('instrumentation register', () => {
  it('gives each connection attempt longer than a long-haul round trip', async () => {
    // Regression: on the Pi every Gutenberg download and cover failed in
    // ~270 ms with "fetch failed" / ETIMEDOUT. Node abandons a connection
    // attempt after 250 ms by default when a host has several addresses,
    // and the Pi's round trip to gutenberg.org is longer than that.
    const net = await import('node:net')
    const env = process.env.NEXT_RUNTIME
    process.env.NEXT_RUNTIME = 'nodejs'
    try {
      const { register } = await import('../instrumentation')
      await register()
      expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThanOrEqual(2_000)
    } finally {
      process.env.NEXT_RUNTIME = env
    }
  })
})
