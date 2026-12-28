import { describe, it, expect, vi, beforeEach } from 'vitest'
import { floatToPcm16 } from '@/lib/audio/pcm'
import { KokoroTtsProvider, PARAGRAPH_PAUSE_MS, KOKORO_CAP_MS, planSegments, MAX_SEGMENT_CHARS, KOKORO_MAX_TOKENS, SENTENCE_PAUSE_MS } from '../kokoro'
import { TtsProviderError } from '../types'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn() }))
import { clientLog } from '@/lib/log/client'

const audioOf = (samples: number[], rate = 24000) => ({
  audio: Float32Array.from(samples),
  sampling_rate: rate,
})

function fakeKokoro(impl?: (text: string, opts: { voice: string }) => unknown) {
  const generate = vi.fn(
    impl ?? (async () => audioOf([0, 0.5, -0.5, 1, -1])),
  )
  return { generate: generate as never, generateMock: generate }
}

describe('floatToPcm16', () => {
  it('scales the full-scale range to 16-bit bounds', () => {
    const pcm = floatToPcm16(Float32Array.from([0, 1, -1]))
    expect(pcm[0]).toBe(0)
    expect(pcm[1]).toBe(32767)
    expect(pcm[2]).toBe(-32768)
  })

  it('clamps samples beyond full scale instead of wrapping', () => {
    const pcm = floatToPcm16(Float32Array.from([2, -2]))
    expect(pcm[0]).toBe(32767)
    expect(pcm[1]).toBe(-32768)
  })

  it('returns an Int16Array of the same length', () => {
    const pcm = floatToPcm16(new Float32Array(7))
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm).toHaveLength(7)
  })
})

describe('KokoroTtsProvider', () => {
  it('declares itself a browser provider that can persist its audio', () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    expect(p.id).toBe('kokoro')
    expect(p.runsIn).toBe('browser')
    expect(p.canPersist).toBe(true)
    expect(p.limits.rpm).toBeNull()
  })

  it('lists the catalogue voices', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    const voices = await p.voices()
    expect(voices).toHaveLength(28)
    expect(voices.map((v) => v.id)).toContain('af_heart')
  })

  it('returns PCM and the model sample rate', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    const { pcm, sampleRate } = await p.synthesize('Hello.', 'af_heart')
    expect(pcm).toBeInstanceOf(Int16Array)
    expect(pcm).toHaveLength(5)
    expect(sampleRate).toBe(24000)
  })

  it('passes the requested voice through to the model', async () => {
    const fake = fakeKokoro()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Hello.', 'bm_george')
    expect(fake.generateMock).toHaveBeenCalledWith('Hello.', { voice: 'bm_george' })
  })

  it('falls back to the default voice when none is given', async () => {
    const fake = fakeKokoro()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Hello.', '')
    expect(fake.generateMock).toHaveBeenCalledWith('Hello.', { voice: 'af_heart' })
  })

  it('loads the model once across many chunks', async () => {
    const loader = vi.fn(async () => fakeKokoro())
    const p = new KokoroTtsProvider({ loader })
    await p.synthesize('One.', 'af_heart')
    await p.synthesize('Two.', 'af_heart')
    await p.synthesize('Three.', 'af_heart')
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('does not start a second load while the first is still in flight', async () => {
    const loader = vi.fn(
      () => new Promise<ReturnType<typeof fakeKokoro>>((resolve) =>
        setTimeout(() => resolve(fakeKokoro()), 10),
      ),
    )
    const p = new KokoroTtsProvider({ loader })
    await Promise.all([
      p.synthesize('One.', 'af_heart'),
      p.synthesize('Two.', 'af_heart'),
    ])
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('rejects text longer than the provider limit', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    await expect(p.synthesize('x'.repeat(5000), 'af_heart')).rejects.toThrow(
      /5000 characters/,
    )
  })

  it('wraps a model failure as a TtsProviderError naming the provider', async () => {
    const p = new KokoroTtsProvider({
      loader: async () =>
        fakeKokoro(async () => {
          throw new Error('onnx session failed')
        }),
    })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
  })

  it('wraps a failed model download rather than leaking the raw error', async () => {
    const p = new KokoroTtsProvider({
      loader: async () => {
        throw new Error('network down')
      },
    })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
  })

  it('retries the load after a failure instead of caching the rejection', async () => {
    let calls = 0
    const loader = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('network down')
      return fakeKokoro()
    })
    const p = new KokoroTtsProvider({ loader })
    await expect(p.synthesize('Hello.', 'af_heart')).rejects.toThrow(TtsProviderError)
    const { pcm } = await p.synthesize('Hello.', 'af_heart')
    expect(pcm).toHaveLength(5)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('Stop mid-download leaves the download running; Stop after it ends the worker', async () => {
    // PR #180 ended the worker on every Stop, which killed a model download
    // in flight and made the next Generate fetch all 305MB again.
    let terminated = 0
    let finish!: () => void
    const loader = Object.assign(
      vi.fn(() => new Promise<ReturnType<typeof fakeKokoro>>((r) => { finish = () => r(fakeKokoro()) })),
      { terminate: () => { terminated += 1 } },
    )
    const p = new KokoroTtsProvider({ loader })
    const loading = p.load()
    p.dispose()
    expect(terminated, 'ended the worker mid-download').toBe(0)

    finish()
    await loading
    p.dispose()
    expect(terminated, 'a loaded model kept its memory after Stop').toBe(1)
  })
})

describe('KokoroTtsProvider.load cancellation', () => {
  const slowLoader = (ms: number) =>
    vi.fn(
      () =>
        new Promise<ReturnType<typeof fakeKokoro>>((resolve) =>
          setTimeout(() => resolve(fakeKokoro()), ms),
        ),
    )

  it('rejects at once for a signal that is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const loader = slowLoader(10_000)
    const p = new KokoroTtsProvider({ loader })
    await expect(p.load(undefined, controller.signal)).rejects.toThrow(/abort/i)
    // Nothing should have been started for a run the caller already cancelled.
    expect(loader).not.toHaveBeenCalled()
  })

  it('stops waiting as soon as the signal aborts mid-download', async () => {
    const controller = new AbortController()
    const p = new KokoroTtsProvider({ loader: slowLoader(10_000) })
    const pending = p.load(undefined, controller.signal)
    controller.abort()
    // The point of the fix: this settles now, not in ten seconds.
    await expect(pending).rejects.toThrow(/abort/i)
  })

  it('keeps the download running so the next attempt reuses it', async () => {
    const controller = new AbortController()
    const loader = slowLoader(20)
    const p = new KokoroTtsProvider({ loader })
    const abandoned = p.load(undefined, controller.signal)
    controller.abort()
    await expect(abandoned).rejects.toThrow(/abort/i)

    // The 326MB already in flight must not be thrown away: a second load
    // waits on the same promise rather than starting a fresh download.
    const model = await p.load()
    expect(model).toBeDefined()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('still resolves normally when no signal is given', async () => {
    const p = new KokoroTtsProvider({ loader: slowLoader(1) })
    await expect(p.load()).resolves.toBeDefined()
  })
})

describe('KokoroTtsProvider — paragraph pauses', () => {
  const RATE = 24000
  const SAMPLES = 10
  // A loader whose model returns a fixed-length clip per call, so any extra
  // samples in the result can only be silence this provider inserted.
  const counting = () =>
    fakeKokoro(async () => ({
      audio: Float32Array.from(Array.from({ length: SAMPLES }, () => 0.5)),
      sampling_rate: RATE,
    }))

  it('inserts silence at a paragraph break', async () => {
    const fake = counting()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    const { pcm } = await p.synthesize('Alpha.\n\nBeta.', 'af_heart')

    const pause = Math.round((RATE * PARAGRAPH_PAUSE_MS) / 1000)
    expect(fake.generateMock).toHaveBeenCalledTimes(2)
    expect(pcm.length).toBe(SAMPLES * 2 + pause)
  })

  it('inserts no silence when there is no paragraph break', async () => {
    const fake = counting()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    const { pcm } = await p.synthesize('Alpha. Beta.', 'af_heart')
    expect(fake.generateMock).toHaveBeenCalledTimes(1)
    expect(pcm.length).toBe(SAMPLES)
  })

  it('inserts one pause per break, not one per segment', async () => {
    const fake = counting()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    const { pcm } = await p.synthesize('One.\n\nTwo.\n\nThree.', 'af_heart')

    const pause = Math.round((RATE * PARAGRAPH_PAUSE_MS) / 1000)
    expect(fake.generateMock).toHaveBeenCalledTimes(3)
    expect(pcm.length).toBe(SAMPLES * 3 + pause * 2)
  })

  it('makes the inserted samples actually silent', async () => {
    // Zeros, not a repeat of the previous samples — a pause that hums is
    // worse than no pause at all.
    const fake = counting()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    const { pcm } = await p.synthesize('Alpha.\n\nBeta.', 'af_heart')

    const pause = Math.round((RATE * PARAGRAPH_PAUSE_MS) / 1000)
    const silence = pcm.slice(SAMPLES, SAMPLES + pause)
    expect(silence.every((s) => s === 0)).toBe(true)
  })

  it('never speaks the separator itself as a segment', async () => {
    // A whitespace-only segment would burn an inference call on nothing.
    const fake = counting()
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Alpha.\n\n', 'af_heart')
    for (const call of fake.generateMock.mock.calls) {
      expect(String(call[0]).trim().length).toBeGreaterThan(0)
    }
  })
})

describe('KokoroTtsProvider — logged events carry no fabricated chunk position', () => {
  beforeEach(() => {
    vi.mocked(clientLog).mockClear()
  })

  // synthesize() has no chunk identity of its own — it never has, in any
  // commit — so a chunkIndex field on its events would have to be invented.
  // An invented ordinal that silently diverges from the book's real position
  // the moment a chunk is served from cache (and never reaches this method)
  // is worse than no field at all: it reads exactly like the real thing to
  // whoever greps it. This is a standing invariant, not a one-off check.
  it('emits tts.chunk.synthesized with real fields and no chunkIndex', async () => {
    const p = new KokoroTtsProvider({ loader: async () => fakeKokoro() })
    await p.synthesize('Hello there.', 'af_heart')

    const calls = vi.mocked(clientLog).mock.calls.map(([e]) => e)
    const synthesized = calls.find((e) => e.event === 'tts.chunk.synthesized')
    expect(synthesized).toEqual(
      expect.objectContaining({ level: 'info', chars: 12, segments: 1 }),
    )
    expect(synthesized).not.toHaveProperty('chunkIndex')

    // The same must hold for every tts.* event this call can produce, not
    // just the one checked above.
    for (const e of calls) {
      if (typeof e.event === 'string' && e.event.startsWith('tts.')) {
        expect(e).not.toHaveProperty('chunkIndex')
      }
    }
  })
})

describe('KokoroTtsProvider — tts.chunk.started', () => {
  beforeEach(() => {
    vi.mocked(clientLog).mockClear()
  })

  // Every other tts.* event fires only after model.generate() returns, so a
  // generate() call that hangs forever emits nothing at all — exactly the
  // failure mode this build exists to make diagnosable. tts.chunk.started
  // fires BEFORE the segment loop so a hang shows up as a started event with
  // no matching synthesized, instead of total silence.
  it('emits tts.chunk.started before generate() is ever called, with chars and segments', async () => {
    let startedLoggedBeforeGenerate = false
    const fake = fakeKokoro(async () => {
      startedLoggedBeforeGenerate = vi
        .mocked(clientLog)
        .mock.calls.some(([e]) => e.event === 'tts.chunk.started')
      return { audio: Float32Array.from([0, 0.5]), sampling_rate: 24000 }
    })
    const p = new KokoroTtsProvider({ loader: async () => fake })
    await p.synthesize('Hello there.', 'af_heart')

    expect(startedLoggedBeforeGenerate).toBe(true)

    const calls = vi.mocked(clientLog).mock.calls.map(([e]) => e)
    const started = calls.find((e) => e.event === 'tts.chunk.started')
    expect(started).toEqual(
      expect.objectContaining({ level: 'info', chars: 12, segments: 1 }),
    )
  })

  it('emits tts.chunk.started even when generate() never resolves (the hang case)', async () => {
    const fake = fakeKokoro(() => new Promise(() => {})) // never settles
    const p = new KokoroTtsProvider({ loader: async () => fake })
    // Deliberately not awaited: a hung generate() must not block the started
    // event, which is the entire point of emitting it up front.
    void p.synthesize('Hello there.', 'af_heart')
    await new Promise((resolve) => setTimeout(resolve, 0))

    const calls = vi.mocked(clientLog).mock.calls.map(([e]) => e)
    expect(calls.some((e) => e.event === 'tts.chunk.started')).toBe(true)
    expect(calls.some((e) => e.event === 'tts.chunk.synthesized')).toBe(false)
  })
})

describe('stopping a chunk mid-synthesis', () => {
  // raceAbort cancels the WAIT, not the work. Before the signal reached in
  // here, pressing Stop left the remaining segments of the current chunk
  // generating inside the module-singleton worker, so the next Generate
  // click shared one ONNX session with a run the user thought was over -
  // doubling GPU pressure on the machine the worker exists to protect.
  function countingModel(onGenerate: () => void) {
    return {
      generate: async (text: string) => {
        onGenerate()
        return { audio: new Float32Array(2400), sampling_rate: 24000 }
      },
    }
  }

  it('stops at the next segment boundary instead of running the chunk out', async () => {
    const controller = new AbortController()
    let calls = 0
    const provider = new KokoroTtsProvider({
      loader: async () =>
        countingModel(() => {
          calls += 1
          // Stop pressed while segment 1 is in flight.
          if (calls === 1) controller.abort()
        }),
    })
    // Four paragraphs: planSegments always breaks on a blank line, so this is
    // four segments, and comfortably under the provider's MAX_CHARS.
    const text = Array.from({ length: 4 }, () => 'A sentence of some length. '.repeat(15)).join('\n\n')
    await expect(
      provider.synthesize(text, 'af_heart', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    // One generate had already started; nothing after it ran.
    expect(calls).toBe(1)
  })

  it('refuses an already-aborted call without even reaching the model', async () => {
    // `loads` is the assertion that matters: an already-cancelled run must
    // not kick off a 326MB model download. This is covered by load()'s own
    // first-line abort check rather than by a guard in synthesize - which is
    // why there isn't one there.
    let loads = 0
    let calls = 0
    const provider = new KokoroTtsProvider({
      loader: async () => {
        loads += 1
        return countingModel(() => { calls += 1 })
      },
    })
    const controller = new AbortController()
    controller.abort()
    await expect(
      provider.synthesize('hello there', 'af_heart', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(loads).toBe(0)
    expect(calls).toBe(0)
  })

  it('still synthesises normally when no signal is given', async () => {
    let calls = 0
    const provider = new KokoroTtsProvider({
      loader: async () => countingModel(() => { calls += 1 }),
    })
    const out = await provider.synthesize('hello there', 'af_heart')
    expect(out.sampleRate).toBe(24000)
    expect(calls).toBe(1)
  })
})

describe('a segment that comes back at the cap', () => {
  // A low sample rate keeps the fake's buffers tiny: only the DURATION
  // matters to this behaviour, and at 24kHz a deep re-split allocates
  // hundreds of megabytes and kills the test worker.
  const SR = 1000

  /**
   * A model that speaks at a fixed rate and CANNOT emit more than the cap —
   * which is exactly what Kokoro does, and what made the truncation silent.
   * It records what it was asked to say, so a test can check that the whole
   * text was spoken rather than merely that the call returned.
   */
  function cappedModel(rate: number, capMs = KOKORO_CAP_MS) {
    const asked: string[] = []
    return {
      asked,
      model: {
        generate: async (text: string) => {
          asked.push(text)
          const ms = Math.min(capMs, text.length * rate)
          return { audio: new Float32Array(Math.round((SR * ms) / 1000)), sampling_rate: SR }
        },
      },
    }
  }

  // Slower than the 58.9 ms/char this build's budget is sized for. That is
  // the whole point: the budget is a guess about a rate that varies by voice,
  // and the re-split is what stops a wrong guess from eating the book.
  const SLOW = 120

  it('re-splits when the budget turns out to be too generous for this voice', async () => {
    const para = 'This is a sentence of quite ordinary length. '.repeat(16) // ~704 chars
    const capped = cappedModel(SLOW)
    const provider = new KokoroTtsProvider({ loader: async () => capped.model })

    await provider.synthesize(para, 'af_heart')

    // It had to ask more than once per planned segment - that only happens
    // when a segment came back at the cap and was split again.
    expect(capped.asked.length).toBeGreaterThan(planSegments(para).length)
    // And nothing it finally accepted was long enough to be cut off.
    for (const text of capped.asked.slice(-2)) {
      expect(text.length * SLOW).toBeLessThan(KOKORO_CAP_MS)
    }
  })

  it('produces audio long enough to hold all of the text', async () => {
    const para = 'This is a sentence of quite ordinary length. '.repeat(16)
    const capped = cappedModel(SLOW)
    const provider = new KokoroTtsProvider({ loader: async () => capped.model })

    const out = await provider.synthesize(para, 'af_heart')
    const ms = (out.pcm.length / out.sampleRate) * 1000
    // Real speech for this text at this rate is ~84s. Before the re-split the
    // two planned segments were each capped at 28.6s and the rest of the
    // paragraph simply vanished.
    expect(ms).toBeGreaterThan(KOKORO_CAP_MS * 2)
  })

  it('still fails loudly when halving cannot get under the cap', async () => {
    // A wall with no sentence boundaries, at a rate where even a sixteenth of
    // it overruns: better one visible error than a paragraph that disappears.
    const wall = 'x'.repeat(600)
    const capped = cappedModel(4000)
    const provider = new KokoroTtsProvider({ loader: async () => capped.model })
    await expect(provider.synthesize(wall, 'af_heart')).rejects.toThrow(/truncated/i)
  })

  it('leaves a segment that is comfortably under the cap alone', async () => {
    const short = 'A short line of text.'
    const capped = cappedModel(58.9)
    const provider = new KokoroTtsProvider({ loader: async () => capped.model })
    await provider.synthesize(short, 'af_heart')
    expect(capped.asked).toEqual([short])
  })
})

describe('sizing segments from what the voice actually does', () => {
  const SR = 1000

  function cappedModel(rate: number, capMs = KOKORO_CAP_MS) {
    const asked: string[] = []
    return {
      asked,
      model: {
        generate: async (text: string) => {
          asked.push(text)
          const ms = Math.min(capMs, text.length * rate)
          return { audio: new Float32Array(Math.round((SR * ms) / 1000)), sampling_rate: SR }
        },
      },
    }
  }

  const body = 'This is a sentence of quite ordinary length. '.repeat(40) // ~1760 chars

  it('widens the budget past the seed once it sees a fast voice', async () => {
    // The distinguishing assertion. Comparing a fast voice against a slow one
    // is satisfied by the re-split alone - it makes the slow voice's calls
    // smaller without the budget ever moving. What only adaptation can do is
    // ask for MORE than the seed rate would have allowed.
    const seedBudget = Math.round((KOKORO_CAP_MS * 0.7) / 58.9) // ~340
    const fast = cappedModel(20)
    const provider = new KokoroTtsProvider({ loader: async () => fast.model })

    // The budget is fixed for the span of one chunk, so the learning shows on
    // the NEXT one. The first chunk is covered by the re-split.
    await provider.synthesize(body, 'v')
    const firstRound = fast.asked.length
    await provider.synthesize(body, 'v')

    const widest = Math.max(...fast.asked.slice(firstRound).map((t) => t.length))
    expect(widest).toBeGreaterThan(seedBudget * 1.5)
  })

  it('narrows the budget past the seed once it sees a slow voice', async () => {
    const seedBudget = Math.round((KOKORO_CAP_MS * 0.7) / 58.9)
    const slow = cappedModel(140)
    const provider = new KokoroTtsProvider({ loader: async () => slow.model })

    await provider.synthesize(body, 'v')
    const firstRound = slow.asked.length
    await provider.synthesize(body, 'v')

    // Planned narrower from the start on the second chunk, rather than
    // re-split down from the seed on every one.
    // Well under the seed, not merely under it: the re-split alone drags the
    // asks down a little, so a loose bound here passes without the budget
    // ever moving. At 140 ms/char the measured budget is ~143 characters.
    const widest = Math.max(...slow.asked.slice(firstRound).map((t) => t.length))
    expect(widest).toBeLessThan(seedBudget * 0.6)
  })

  it('makes fewer calls for a fast voice than a slow one', async () => {
    const run = async (rate: number) => {
      const m = cappedModel(rate)
      const provider = new KokoroTtsProvider({ loader: async () => m.model })
      await provider.synthesize(body, 'v')
      const firstRound = m.asked.length
      await provider.synthesize(body, 'v')
      return m.asked.length - firstRound
    }
    // The point of measuring: a fast voice should not be chopped into the
    // seams a slow voice needs, and a slow voice should not overrun.
    expect(await run(20)).toBeLessThan(await run(140))
  })

  it('never lets a measured segment exceed the cap', async () => {
    for (const rate of [20, 58.9, 100, 140, 200]) {
      const capped = cappedModel(rate)
      const out = await new KokoroTtsProvider({ loader: async () => capped.model }).synthesize(
        body,
        'v',
      )
      // Every accepted call came back under the cap, and the audio is long
      // enough to contain all of the text at that voice's rate.
      const ms = (out.pcm.length / out.sampleRate) * 1000
      expect(ms).toBeGreaterThanOrEqual(body.length * rate * 0.95)
    }
  })

  it('catches a truncation that lands just under the old threshold', async () => {
    // The real one. A segment measured at 27,470ms came back at 0.96 of the
    // cap and sailed through a 0.98 check, which is how the truncation
    // shipped twice. Kokoro does not stop at exactly the cap.
    const sneaky = cappedModel(140, 27_470)
    const out = await new KokoroTtsProvider({ loader: async () => sneaky.model }).synthesize(
      body,
      'v',
    )
    const ms = (out.pcm.length / out.sampleRate) * 1000
    expect(ms).toBeGreaterThanOrEqual(body.length * 140 * 0.95)
  })

  it('stays inside its sanity rails whatever it measures', async () => {
    const absurd = cappedModel(0.01) // implausibly fast
    await new KokoroTtsProvider({ loader: async () => absurd.model }).synthesize(body, 'v')
    for (const text of absurd.asked) {
      expect(text.length).toBeLessThanOrEqual(MAX_SEGMENT_CHARS)
    }
  })
})

describe('truncation detected on the unit the model actually counts', () => {
  const SR = 1000

  /**
   * A model that truncates on PHONEME TOKENS, the way Kokoro really does:
   * kokoro-js tokenizes with `truncation: true`, so anything past 510 is
   * discarded and the short audio comes back without an error. It reports
   * the untruncated count the way the worker now does.
   *
   * `ratioFor` lets one text phonemize far more densely than another - a run
   * of numerals or abbreviations against ordinary prose - which is the case
   * a character budget cannot see and a token count can.
   */
  function tokenCappedModel(ratioFor: (text: string) => number, msPerToken: number) {
    const asked: string[] = []
    return {
      asked,
      model: {
        generate: async (text: string) => {
          asked.push(text)
          const tokens = Math.max(1, Math.round(text.length / ratioFor(text)))
          const spoken = Math.min(tokens, KOKORO_MAX_TOKENS)
          return {
            audio: new Float32Array(Math.round((SR * spoken * msPerToken) / 1000)),
            sampling_rate: SR,
            tokens,
          }
        },
      },
    }
  }

  const prose = 'This is a sentence of quite ordinary length. '.repeat(40)
  // Ordinary prose phonemizes at ~3.5 chars/token; this passage at 0.8, so a
  // budget calibrated on the prose lets it run far past the token limit.
  const DENSE = '1997 Ltd. 3.14159 Dr. XVII 42% approx. '
  const ratio = (text: string) => (text.includes('XVII') ? 0.8 : 3.5)

  it('catches a truncation the duration check cannot see', async () => {
    // The real shape of this failure, which needs two chunks to reproduce:
    // the provider calibrates on ordinary prose (~3.5 chars/token, so the
    // budget widens to the 800-char rail), and THEN meets a dense passage of
    // numerals and abbreviations that phonemizes at 0.8. 800 characters of
    // that is ~1000 tokens - truncated - while the voice is fast enough that
    // even a full 510-token segment returns at ~10s, nowhere near the 28.6s
    // cap. Every duration threshold passes it. The token count does not.
    const fast = tokenCappedModel(ratio, 20)
    const provider = new KokoroTtsProvider({ loader: async () => fast.model })

    await provider.synthesize(prose, 'v')
    const firstRound = fast.asked.length
    const denseText = DENSE.repeat(30)
    const out = await provider.synthesize(denseText, 'v')

    const round2 = fast.asked.slice(firstRound)
    const tokensOf = (t: string) => Math.round(t.length / ratio(t))

    // The scenario really did overrun - otherwise this test proves nothing
    // about detection, only that the budget happened to be small enough.
    expect(round2.some((t) => tokensOf(t) > KOKORO_MAX_TOKENS)).toBe(true)

    // And it recovered. `asked` records rejected attempts as well as accepted
    // ones, so the honest assertion is about the audio that came out: it
    // holds every token of the text, which a truncated segment could not.
    const ms = (out.pcm.length / out.sampleRate) * 1000
    expect(ms).toBeGreaterThanOrEqual(Math.round(denseText.length / 0.8) * 20 * 0.9)
  })

  it('produces audio for all of the text when tokens drive the split', async () => {
    const fast = tokenCappedModel(ratio, 20)
    const provider = new KokoroTtsProvider({ loader: async () => fast.model })
    await provider.synthesize(prose, 'v')

    const denseText = DENSE.repeat(30)
    const out = await provider.synthesize(denseText, 'v')
    const ms = (out.pcm.length / out.sampleRate) * 1000
    expect(ms).toBeGreaterThanOrEqual(Math.round(denseText.length / 0.8) * 20 * 0.9)
  })

  it('sizes segments from characters-per-token, not from milliseconds', async () => {
    // Fast AND dense: the duration estimate would allow the full 800-char
    // rail, while the token measurement allows only ~408. The two answers
    // are far apart, so which one the budget uses is visible.
    const dense = tokenCappedModel(() => 1.0, 10)
    const provider = new KokoroTtsProvider({ loader: async () => dense.model })
    await provider.synthesize(prose, 'v')
    const firstRound = dense.asked.length
    await provider.synthesize(prose, 'v')

    const widest = Math.max(...dense.asked.slice(firstRound).map((t) => t.length))
    expect(widest).toBeLessThanOrEqual(Math.round(KOKORO_MAX_TOKENS * 0.8) + 40)
  })

  it('falls back to the duration check when a backend reports no tokens', async () => {
    // Mocks and older backends report nothing; the old heuristic still has to
    // work, or this change would quietly disable the protection.
    const asked: string[] = []
    const model = {
      generate: async (text: string) => {
        asked.push(text)
        const ms = Math.min(KOKORO_CAP_MS, text.length * 140)
        return { audio: new Float32Array(Math.round((SR * ms) / 1000)), sampling_rate: SR }
      },
    }
    const out = await new KokoroTtsProvider({ loader: async () => model }).synthesize(prose, 'v')
    const ms = (out.pcm.length / out.sampleRate) * 1000
    expect(ms).toBeGreaterThanOrEqual(prose.length * 140 * 0.95)
  })
})

describe('dead air between segments', () => {
  const SR = 24000

  /** Every segment comes back padded with silence, the way Kokoro's do. */
  function paddedModel(padMs: number, speechMs: number) {
    const calls: number[] = []
    return {
      calls,
      model: {
        generate: async () => {
          const total = Math.round((SR * (padMs * 2 + speechMs)) / 1000)
          const audio = new Float32Array(total)
          const lead = Math.round((SR * padMs) / 1000)
          const speech = Math.round((SR * speechMs) / 1000)
          for (let i = 0; i < speech; i += 1) audio[lead + i] = Math.sin(i / 4) * 0.5
          calls.push(total)
          return { audio, sampling_rate: SR }
        },
      },
    }
  }

  it('does not concatenate the model’s own leading and trailing silence', async () => {
    // Measured on a real rendition, each seam carried ~700ms of dead air.
    // Over a book split finely enough to stay under the token limit that is
    // minutes of silence the author never wrote.
    const padded = paddedModel(350, 1000)
    const text = 'One sentence here. Another sentence here. A third one here.'
    const out = await new KokoroTtsProvider({ loader: async () => padded.model }).synthesize(
      text,
      'v',
    )

    const rawMs = (padded.calls.reduce((n, c) => n + c, 0) / SR) * 1000
    const keptMs = (out.pcm.length / out.sampleRate) * 1000
    // Each call contributed 1700ms raw and ~1010ms of speech plus buffer.
    expect(keptMs).toBeLessThan(rawMs * 0.75)
  })

  it('still splices the paragraph pause the book asked for', async () => {
    const padded = paddedModel(350, 1000)
    const twoParas = 'First paragraph.\n\nSecond paragraph.'
    const out = await new KokoroTtsProvider({ loader: async () => padded.model }).synthesize(
      twoParas,
      'v',
    )
    const single = await new KokoroTtsProvider({ loader: async () => padded.model }).synthesize(
      'First paragraph.',
      'v',
    )
    const twoMs = (out.pcm.length / out.sampleRate) * 1000
    const oneMs = (single.pcm.length / single.sampleRate) * 1000
    // Two trimmed segments plus exactly one deliberate pause.
    expect(twoMs - oneMs * 2).toBeGreaterThan(PARAGRAPH_PAUSE_MS * 0.9)
  })
})

describe('the gap between one sentence and the next', () => {
  const SR = 24000
  const SPEECH_MS = 1000

  // Every segment comes back padded, the way Kokoro's really are. Trimming
  // that padding is what stopped fine segmentation from dragging - and it is
  // also what removed the only space between two sentences that happen to
  // fall either side of a segment boundary.
  function paddedModel() {
    const calls: string[] = []
    return {
      calls,
      model: {
        generate: async (text: string) => {
          calls.push(text)
          const lead = Math.round(SR * 0.35)
          const speech = Math.round((SR * SPEECH_MS) / 1000)
          const audio = new Float32Array(lead * 2 + speech)
          for (let i = 0; i < speech; i += 1) audio[lead + i] = Math.sin(i / 4) * 0.5
          return { audio, sampling_rate: SR }
        },
      },
    }
  }

  const msOf = (out: { pcm: Int16Array; sampleRate: number }) =>
    (out.pcm.length / out.sampleRate) * 1000

  it('leaves a pause between segments inside a paragraph', async () => {
    const m = paddedModel()
    // One paragraph, no blank lines, long enough that the provider's own
    // budget splits it - which is the case that went abrupt.
    const text = 'A sentence of quite ordinary length. '.repeat(30)
    const out = await new KokoroTtsProvider({ loader: async () => m.model }).synthesize(text, 'v')

    expect(m.calls.length).toBeGreaterThan(1)
    const gaps = m.calls.length - 1
    const speechOnly = m.calls.length * SPEECH_MS
    // Each boundary contributes roughly one inter-sentence pause. Generous
    // bounds because the trim keeps a small buffer either side.
    expect(msOf(out) - speechOnly).toBeGreaterThan(gaps * SENTENCE_PAUSE_MS * 0.7)
  })

  it('still gives a paragraph break the longer pause', async () => {
    const a = paddedModel()
    const sentenceGap = await new KokoroTtsProvider({ loader: async () => a.model }).synthesize(
      'First part. Second part.',
      'v',
    )
    const b = paddedModel()
    const paragraphGap = await new KokoroTtsProvider({ loader: async () => b.model }).synthesize(
      'First part.\n\nSecond part.',
      'v',
    )
    // The paragraph version is two calls with a 600ms gap; the sentence one
    // is a single call with none.
    expect(msOf(paragraphGap)).toBeGreaterThan(msOf(sentenceGap))
  })

  it('does not stack a trailing pause on the end of a chunk', async () => {
    // The next chunk brings its own leading gap; one here would just add up
    // at every chunk boundary across 448 of them.
    const m = paddedModel()
    const out = await new KokoroTtsProvider({ loader: async () => m.model }).synthesize(
      'Only one sentence.',
      'v',
    )
    expect(m.calls).toHaveLength(1)
    // Speech plus the trim buffer, and nothing else.
    expect(msOf(out)).toBeLessThan(SPEECH_MS + SENTENCE_PAUSE_MS)
  })
})

describe('word timings in the chunk\'s own audio clock', () => {
  const SR = 24000
  const FRAME = 600 // samples per duration frame; 25ms at 24kHz

  // Hand-built segment: `lead` frames of pad/silence, speech through the end
  // of the last spoken phoneme, then trailing silence. `frames` are the
  // rounded durations (pad, one per phoneme char, pad); the audio is exactly
  // sum(frames) * 600 samples long, the invariant the provider checks.
  const segment = (phonemes: string, frames: number[], speechEndFrame: number) => {
    const audio = new Float32Array(frames.reduce((a, b) => a + b, 0) * FRAME)
    audio.fill(0.5, frames[0] * FRAME, speechEndFrame * FRAME)
    return { audio, sampling_rate: SR, durations: Float32Array.from(frames), phonemes }
  }

  it('offsets word times by trimmed silence, pauses and concatenation (the drift bug)', async () => {
    // Regression: timings were computed per segment in the model's own
    // untrimmed clock, so every word after the first segment landed early by
    // the silence trimmed away plus the pause spliced in.
    const outputs: Record<string, ReturnType<typeof segment>> = {
      // frames: pad 4 | "won" 2+2+2 | space 1 | "tu" 3+3 | "." 1 | pad 2 = 20
      'One two.\n\n': segment('won tu.', [4, 2, 2, 2, 1, 3, 3, 1, 2], 18),
      // frames: pad 6 | "Tri" 2+2+2 | space 1 | "for" 2+2+2 | "." 1 | pad 2 = 22
      'Three four.': segment('Tri for.', [6, 2, 2, 2, 1, 2, 2, 2, 1, 2], 20),
    }
    const model = fakeKokoro(async (text) => outputs[text])
    const out = await new KokoroTtsProvider({ loader: async () => model }).synthesize(
      'One two.\n\nThree four.',
      'v',
    )

    // Trim keeps 5ms = 120 samples either side of the speech.
    // Segment 1: speech 2400..10800, so trimmed to 2280..10920 = 8640 samples
    //   = 360ms, trim start 95ms. Its "One" is at 100ms untrimmed -> 5ms out.
    // Pause after segment 1: PARAGRAPH_PAUSE_MS = 600ms.
    // Segment 2: speech starts at frame 6 = 150ms untrimmed, trim start
    //   3600 - 120 = 3480 samples = 145ms.
    // "Three" = 360 (segment 1 kept) + 600 (pause) + (150 - 145) = 965ms.
    const [one, two, three, four] = out.timings!
    expect(one).toEqual({ start: 0, end: 3, startMs: 5, endMs: 155 })
    expect(three).toMatchObject({ start: 10, end: 15, startMs: 360 + PARAGRAPH_PAUSE_MS + 5 })
    expect(two.startMs).toBe(180)
    expect(four).toMatchObject({ start: 16, end: 20 })
  })
})
