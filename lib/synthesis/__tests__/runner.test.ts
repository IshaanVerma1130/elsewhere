import { describe, it, expect, vi } from 'vitest'
import { synthesizeBook, type RunnerEvent } from '../runner'

function fetchReturning(...responses: { ok: boolean; status?: number; body?: unknown }[]) {
  const impl = vi.fn()
  for (const r of responses) {
    impl.mockResolvedValueOnce({
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 500),
      json: async () => r.body ?? {},
    })
  }
  return impl as unknown as typeof fetch
}

const ok = { ok: true, body: { cached: false, durationMs: 100 } }

describe('synthesizeBook', () => {
  it('synthesizes every chunk in order', async () => {
    const fetchImpl = fetchReturning(ok, ok, ok)
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })

    const calls = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.map((c) => c[0])).toEqual([
      '/api/chunks/a/synthesize',
      '/api/chunks/b/synthesize',
      '/api/chunks/c/synthesize',
    ])
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('sends the chosen voice', async () => {
    const fetchImpl = fetchReturning(ok)
    await synthesizeBook({ chunkIds: ['a'], voiceId: 'Puck', onEvent: () => {}, fetchImpl })
    const init = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(JSON.parse(init.body).voiceId).toBe('Puck')
  })

  it('reports progress as it goes', async () => {
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl: fetchReturning(ok, ok),
    })
    const progress = events.filter((e) => e.type === 'progress')
    expect(progress).toEqual([
      { type: 'progress', done: 1, total: 2, made: 1 },
      { type: 'progress', done: 2, total: 2, made: 2 },
    ])
  })

  it('stops at a 429 and reports quota rather than hammering the API', async () => {
    const fetchImpl = fetchReturning(ok, { ok: false, status: 429, body: { error: 'quota' } }, ok)
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(events.some((e) => e.type === 'quota')).toBe(true)
    expect(events.some((e) => e.type === 'done')).toBe(false)
  })

  it('reports a failed chunk but continues with the rest', async () => {
    const fetchImpl = fetchReturning(
      { ok: false, status: 500, body: { error: 'boom' } },
      ok,
    )
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)
    expect(events.find((e) => e.type === 'error')).toMatchObject({ message: 'boom' })
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  // Pins finding 2 of the whole-phase review: one systemic error (a revoked
  // API key, a provider outage) fails every chunk identically, and without a
  // cap the loop burned all ~448 chunks of a real book on real outbound
  // calls. Verified this test fails (10 fetches, a 'done' event, no
  // 'stalled') when the consecutive-failure check in runner.ts is removed.
  it('stops the run after five consecutive failures instead of burning the whole book', async () => {
    const failure = { ok: false, status: 500, body: { error: 'key revoked' } }
    const fetchImpl = fetchReturning(...Array(10).fill(failure))
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })

    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(5)
    expect(events.at(-1)).toEqual({ type: 'stalled', failures: 5 })
    expect(events.some((e) => e.type === 'done')).toBe(false)
  })

  it('counts a rejected fetch towards the consecutive-failure cap too', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })

    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(5)
    expect(events.at(-1)).toEqual({ type: 'stalled', failures: 5 })
  })

  // Consecutive, not cumulative: a book with scattered bad chunks must still
  // finish. Four failures, a success, then four more failures is eight
  // failures in total but never five in a row.
  it('does not stop when a success breaks up the failures, and genuinely resets the counter', async () => {
    const failure = { ok: false, status: 500, body: { error: 'boom' } }
    const fetchImpl = fetchReturning(
      failure, failure, failure, failure,
      ok,
      failure, failure, failure, failure,
      ok,
    )
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl,
    })

    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(10)
    expect(events.some((e) => e.type === 'stalled')).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('never has more than one request in flight at a time', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const fetchImpl = vi.fn(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      // Yield a few times so a concurrent caller (e.g. Promise.all over the
      // chunk ids) would overlap with this call before it resolves.
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { ok: true, status: 200, json: async () => ({ cached: false }) }
    }) as unknown as typeof fetch

    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: () => {},
      fetchImpl,
    })

    expect(maxInFlight).toBe(1)
  })

  it('stops when aborted, emitting aborted as the last event with no done after it', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => {
      controller.abort()
      return { ok: true, status: 200, json: async () => ({ cached: false }) }
    }) as unknown as typeof fetch

    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      signal: controller.signal,
      fetchImpl,
    })
    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    expect(events.at(-1)).toEqual({ type: 'aborted' })
    expect(events.some((e) => e.type === 'done')).toBe(false)
  })

  it('emits aborted and dispatches zero fetches when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = fetchReturning(ok, ok, ok)

    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b', 'c'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      signal: controller.signal,
      fetchImpl,
    })

    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
    expect(events).toEqual([{ type: 'aborted' }])
  })

  it('passes the abort signal through to fetch so an in-flight request is actually cancelled', async () => {
    const controller = new AbortController()
    const fetchImpl = fetchReturning(ok)

    await synthesizeBook({
      chunkIds: ['a'],
      voiceId: 'Kore',
      onEvent: () => {},
      signal: controller.signal,
      fetchImpl,
    })

    const init = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(init.signal).toBe(controller.signal)
  })

  it('does not report a cancelled in-flight request as a failed chunk', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => {
      // Mirrors real fetch: aborting mid-request makes the fetch promise
      // reject with an AbortError, after signal.aborted is already true.
      controller.abort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }) as unknown as typeof fetch

    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: ['a', 'b'],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      signal: controller.signal,
      fetchImpl,
    })

    expect((fetchImpl as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
    expect(events).toEqual([{ type: 'aborted' }])
    expect(events.some((e) => e.type === 'error')).toBe(false)
  })

  it('handles an empty book', async () => {
    const events: RunnerEvent[] = []
    await synthesizeBook({
      chunkIds: [],
      voiceId: 'Kore',
      onEvent: (e) => events.push(e),
      fetchImpl: fetchReturning(),
    })
    expect(events).toEqual([{ type: 'done' }])
  })
})
