import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Pins the fix from fix-round-1: @sentry/node-core's _init() calls
// esmLoader.initializeEsmLoader() - which patches Node's module loader -
// unconditionally, before the `enabled` option inside sentry.server.config.ts
// is ever read. `enabled: false` alone does NOT make an unset SENTRY_DSN a
// no-op; only never importing the config module does. This test pins that
// property directly rather than trusting the `enabled` flag to cover it.
describe('register (Sentry gate)', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    vi.resetModules()
    process.env = { ...ORIGINAL_ENV }
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
  })

  it('never imports the sentry config when SENTRY_DSN is unset', async () => {
    delete process.env.SENTRY_DSN
    process.env.NEXT_RUNTIME = 'nodejs'

    const serverConfig = vi.fn()
    const edgeConfig = vi.fn()
    vi.doMock('../sentry.server.config', () => {
      serverConfig()
      return {}
    })
    vi.doMock('../sentry.edge.config', () => {
      edgeConfig()
      return {}
    })

    const { register } = await import('../instrumentation')
    await register()

    expect(serverConfig).not.toHaveBeenCalled()
    expect(edgeConfig).not.toHaveBeenCalled()
  })

  it('imports the nodejs config when SENTRY_DSN is set and the runtime is nodejs', async () => {
    process.env.SENTRY_DSN = 'https://key@example.ingest.sentry.io/1'
    process.env.NEXT_RUNTIME = 'nodejs'

    const serverConfig = vi.fn()
    const edgeConfig = vi.fn()
    vi.doMock('../sentry.server.config', () => {
      serverConfig()
      return {}
    })
    vi.doMock('../sentry.edge.config', () => {
      edgeConfig()
      return {}
    })

    const { register } = await import('../instrumentation')
    await register()

    expect(serverConfig).toHaveBeenCalledTimes(1)
    expect(edgeConfig).not.toHaveBeenCalled()
  })
})
