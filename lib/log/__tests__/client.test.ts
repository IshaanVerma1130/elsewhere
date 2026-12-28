// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { clientLog, flushClientLogs, installClientErrorHandlers, __resetClientLogForTests } from '../client'

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  __resetClientLogForTests()
  fetchMock = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

describe('client logging', () => {
  it('queues without sending until a flush trigger', () => {
    clientLog({ level: 'info', event: 'a' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('flushes once the queue reaches 20 events', () => {
    for (let i = 0; i < 20; i += 1) clientLog({ level: 'info', event: `e${i}` })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(bodyOf(fetchMock.mock.calls[0]).events).toHaveLength(20)
  })

  it('posts to /api/logs', () => {
    clientLog({ level: 'error', event: 'a' })
    flushClientLogs()
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/logs')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST')
  })

  it('flushes on a 10 second timer', () => {
    vi.useFakeTimers()
    clientLog({ level: 'info', event: 'a' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('drops oldest beyond 200 queued and records the count once', () => {
    // A runaway loop must degrade to a counter, not unbounded memory.
    for (let i = 0; i < 260; i += 1) clientLog({ level: 'info', event: `e${i}` })
    flushClientLogs()
    const sent = fetchMock.mock.calls.flatMap((c) => bodyOf(c).events)
    expect(sent.some((e: { event: string }) => e.event === 'app.client.dropped')).toBe(true)
  })

  // A rejected fetch must not throw synchronously, must not escape as an
  // unhandled rejection, and must not leave the reporter unusable for the
  // rest of the session — a broken flush poisoning every later log call
  // would be worse than the original network failure.
  it('never throws when the network fails, and logging still works afterwards', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    clientLog({ level: 'error', event: 'a' })

    let unhandled: unknown = null
    const onUnhandledRejection = (reason: unknown) => {
      unhandled = reason
    }
    process.on('unhandledRejection', onUnhandledRejection)

    expect(() => flushClientLogs()).not.toThrow()

    // Give the rejected fetch promise a turn to settle. Node only reports
    // 'unhandledRejection' after a macrotask boundary (to allow a .catch
    // attached later in the same tick to still count as handled), so a
    // bare microtask flush is not enough here.
    await new Promise((resolve) => setTimeout(resolve, 0))
    process.off('unhandledRejection', onUnhandledRejection)
    expect(unhandled).toBeNull()

    // The queue must not be stuck holding the failed batch: a later event
    // must reach the server normally.
    fetchMock.mockResolvedValue({ ok: true })
    clientLog({ level: 'info', event: 'b' })
    flushClientLogs()
    const lastCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]
    expect(bodyOf(lastCall).events.some((e: { event: string }) => e.event === 'b')).toBe(true)
  })

  it('clears the queue on flush so events are not sent twice', () => {
    clientLog({ level: 'info', event: 'a' })
    flushClientLogs()
    flushClientLogs()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports an uncaught error as app.client.error', () => {
    const uninstall = installClientErrorHandlers()
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
    flushClientLogs()
    const events = bodyOf(fetchMock.mock.calls[0]).events
    expect(events.some((e: { event: string }) => e.event === 'app.client.error')).toBe(true)
    uninstall()
  })

  // jsdom has no PromiseRejectionEvent constructor, so the rejection is
  // simulated with a plain Event carrying the `reason` field the real
  // handler reads — everything the handler touches on the event object.
  function fakeRejectionEvent(reason: unknown): Event {
    const event = new Event('unhandledrejection') as Event & { reason: unknown }
    event.reason = reason
    return event
  }

  it('reports an unhandled promise rejection as app.client.unhandledrejection, distinct from app.client.error', () => {
    const uninstall = installClientErrorHandlers()
    window.dispatchEvent(fakeRejectionEvent(new Error('worker hung')))
    flushClientLogs()
    const events = bodyOf(fetchMock.mock.calls[0]).events
    expect(
      events.some((e: { event: string }) => e.event === 'app.client.unhandledrejection'),
    ).toBe(true)
    // The two failure modes (a thrown sync error vs. a rejected promise —
    // how a worker hang actually surfaces) must be tellable apart by event
    // name alone.
    expect(events.some((e: { event: string }) => e.event === 'app.client.error')).toBe(false)
    uninstall()
  })

  it('stops reporting after uninstall', () => {
    installClientErrorHandlers()()
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
    flushClientLogs()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // The timer, visibilitychange, and an explicit flushClientLogs() call are
  // never gated on an in-flight send — only clientLog's own threshold
  // auto-trigger is. Safety instead comes from every flush taking an
  // atomic snapshot-then-clear of the queue, so an explicit flush fired
  // while an earlier one is still in flight must neither drop nor
  // duplicate anything.
  it('sends every event exactly once when a flush is triggered while another is already in flight', async () => {
    let resolveFirst: (value: { ok: boolean }) => void = () => {}
    const firstFetch = new Promise<{ ok: boolean }>((resolve) => {
      resolveFirst = resolve
    })
    fetchMock.mockImplementationOnce(() => firstFetch)
    fetchMock.mockResolvedValue({ ok: true })

    // Reaching 20 auto-flushes, kicking off the first (still-pending) send.
    for (let i = 0; i < 20; i += 1) clientLog({ level: 'info', event: `x${i}` })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // A new event queues behind the in-flight send, then an explicit flush
    // — which must not be blocked by the outstanding request — sends it.
    clientLog({ level: 'info', event: 'y' })
    flushClientLogs()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    resolveFirst({ ok: true })
    await Promise.resolve()
    await Promise.resolve()

    const sent = fetchMock.mock.calls.flatMap((c) => bodyOf(c).events as { event: string }[])
    const expectedNames = [...Array.from({ length: 20 }, (_, i) => `x${i}`), 'y']
    for (const name of expectedNames) {
      expect(sent.filter((e) => e.event === name)).toHaveLength(1)
    }
  })

  // The server hard-rejects (400, whole batch dropped) any request over 50
  // events, so a flush deep enough to need several requests must actually
  // split into ones that respect that cap. 120 forces an uneven remainder
  // rather than a tidy multiple of 50, so an off-by-one in the split point
  // can't hide. (clientLog's own 20-event auto-flush fires first here,
  // sending the first 20 on its own; the remaining 100 queue up and are
  // drained by the explicit flushClientLogs() below. Either way, every
  // request the reporter makes must obey the 50 cap, and every event must
  // show up exactly once across all of them.)
  it('splits a deep flush into requests no larger than 50, without dropping or duplicating events', () => {
    for (let i = 0; i < 120; i += 1) clientLog({ level: 'info', event: `c${i}` })
    flushClientLogs()

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1)
    for (const call of fetchMock.mock.calls) {
      expect(bodyOf(call).events.length).toBeLessThanOrEqual(50)
    }

    const sentNames = fetchMock.mock.calls
      .flatMap((c) => bodyOf(c).events as { event: string }[])
      .map((e) => e.event)
      .sort()
    const expectedNames = Array.from({ length: 120 }, (_, i) => `c${i}`).sort()
    expect(sentNames).toEqual(expectedNames)
  })
})
