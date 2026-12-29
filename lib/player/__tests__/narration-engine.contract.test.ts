// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NarrationEngine, NarrationEvents, NarrationPosition } from '../narration-engine'
import { GeneratedAudioEngine } from '../generated-audio-engine'
import { buildTimeline } from '../timeline'
import type { ManifestEntry } from '../manifest'

/**
 * One engine under test, with the two things only its own medium can say:
 * what is actually being narrated right now, and how a chunk comes to an end.
 */
type Harness = {
  engine: NarrationEngine<unknown>
  /** The chunk and offset the medium is narrating, or null when it is silent. */
  heard: () => NarrationPosition | null
  /** The medium reaches the end of the chunk it is narrating. */
  finishChunk: () => void
}

/**
 * The decision the abstraction makes, stated once so every engine is held
 * to it: a seek lands where it was asked to, and the end of a chunk moves
 * on to the next. A device-voice engine runs this same contract with a fake
 * speechSynthesis behind its harness.
 *
 * `make` loads three chunks, 0 to 2, each long enough to seek into.
 */
function narrationEngineContract(name: string, make: () => Harness) {
  describe(`${name}, as a narration engine`, () => {
    const events = (): NarrationEvents => ({ onProgress: vi.fn(), onEnded: vi.fn(), onError: vi.fn() })

    it('resumes a seek into the middle of another chunk from that offset', () => {
      const { engine, heard } = make()
      engine.listen(events())
      engine.seek({ chunkIndex: 0, offset: 0 })
      engine.play()
      engine.pause()

      engine.seek({ chunkIndex: 1, offset: 600 })
      engine.play()

      expect(heard()).toEqual({ chunkIndex: 1, offset: 600 })
    })

    it('moves on to the next chunk when one ends', () => {
      const { engine, heard, finishChunk } = make()
      const e = events()
      engine.listen(e)
      engine.seek({ chunkIndex: 0, offset: 0 })
      engine.play()

      finishChunk()
      expect(e.onEnded).toHaveBeenCalledWith({ chunkIndex: 0, next: 1 })

      // What the player does with that: its position moves to the start of
      // the next chunk, and it re-asserts that position and play.
      engine.seek({ chunkIndex: 1, offset: 0 })
      engine.play()
      expect(heard()).toEqual({ chunkIndex: 1, offset: 0 })
    })
  })
}

const entry = (i: number): ManifestEntry => ({
  chunkId: `c${i}`, chunkIndex: i, chapterId: 'ch', storageKey: `key-${i}`, renditionId: `r${i}`,
  durationMs: 2000, textLength: 100, sentenceOffsets: [], status: 'ready',
})

// jsdom has no media pipeline. play() and pause() are recorded so the
// harness knows which element, if any, is sounding.
let sounding: HTMLMediaElement | null = null
beforeEach(() => {
  sounding = null
  HTMLMediaElement.prototype.play = vi.fn(function (this: HTMLMediaElement) {
    sounding = this
    return Promise.resolve()
  })
  HTMLMediaElement.prototype.pause = vi.fn(function (this: HTMLMediaElement) {
    if (sounding === this) sounding = null
  })
  HTMLMediaElement.prototype.load = vi.fn()
})

narrationEngineContract('GeneratedAudioEngine', () => {
  const timeline = buildTimeline([entry(0), entry(1), entry(2)])
  const src = (i: number) => `blob:chunk-${i}`
  const engine = new GeneratedAudioEngine()
  engine.open()
  engine.load({ timeline, resolve: src })
  return {
    engine,
    heard: () => {
      if (!sounding) return null
      const chunkIndex = timeline.slots.findIndex((s) => src(s.chunkIndex) === sounding!.getAttribute('src'))
      return { chunkIndex, offset: sounding.currentTime * 1000 }
    },
    finishChunk: () => {
      // An element that has ended is no longer sounding.
      const el = sounding!
      sounding = null
      el.dispatchEvent(new Event('ended'))
    },
  }
})
