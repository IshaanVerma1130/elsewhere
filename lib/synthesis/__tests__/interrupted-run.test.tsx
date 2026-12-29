import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { markRunStarted, clearRun, interruptedRun } from '../interrupted-run'

/**
 * An in-memory Storage, installed as the global.
 *
 * jsdom does not expose localStorage in this setup - `typeof localStorage`
 * is 'undefined' even with a real document origin - so the happy path is
 * untestable against the environment. Supplying the store directly also
 * makes the case that matters most trivial to exercise: a private window,
 * where every accessor THROWS rather than returning null.
 */
function memoryStorage(behaviour: 'works' | 'throws' = 'works') {
  const map = new Map<string, string>()
  const guard = <T,>(fn: () => T): T => {
    if (behaviour === 'throws') throw new Error('storage blocked')
    return fn()
  }
  return {
    getItem: (k: string) => guard(() => map.get(k) ?? null),
    setItem: (k: string, v: string) => guard(() => void map.set(k, v)),
    removeItem: (k: string) => guard(() => void map.delete(k)),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  } as Storage
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('remembering that a run was in flight', () => {
  // A ~4 hour generation is long enough that the page will sometimes die
  // under it. The marker exists so the next load can say so, and it is
  // cleared on every ending the code actually reaches - so surviving means
  // precisely one thing: the page went away mid-run.
  it('reports nothing for a book that was never started', () => {
    expect(interruptedRun('book-1')).toBeNull()
  })

  it('reports the run after a start with no ending', () => {
    markRunStarted('book-1', 'af_heart')
    expect(interruptedRun('book-1')).toMatchObject({ voiceId: 'af_heart' })
  })

  it('reports nothing once the run ends', () => {
    markRunStarted('book-1', 'af_heart')
    clearRun('book-1')
    expect(interruptedRun('book-1')).toBeNull()
  })

  it('keeps books separate, so one interrupted run does not haunt another', () => {
    markRunStarted('book-1', 'af_heart')
    expect(interruptedRun('book-2')).toBeNull()
    clearRun('book-2')
    expect(interruptedRun('book-1')).not.toBeNull()
  })

  it('remembers WHICH voice was running', () => {
    // Resuming under whatever the selector happens to show would generate a
    // second parallel set of renditions under a different key.
    markRunStarted('book-1', 'bf_lily')
    expect(interruptedRun('book-1')?.voiceId).toBe('bf_lily')
  })

  it('survives a reload, which is the entire point', () => {
    markRunStarted('book-1', 'af_heart')
    // A fresh page sees only what is in storage.
    const raw = localStorage.getItem('audiobook:run:book-1')
    expect(raw).toBeTruthy()
    expect(interruptedRun('book-1')).not.toBeNull()
  })

  it('says nothing rather than throwing when storage is unavailable', () => {
    // Private windows and blocked site data make every accessor throw. A
    // degraded offer is fine; a crash on page load is not.
    vi.stubGlobal('localStorage', memoryStorage('throws'))
    expect(() => markRunStarted('book-1', 'af_heart')).not.toThrow()
    expect(interruptedRun('book-1')).toBeNull()
    expect(() => clearRun('book-1')).not.toThrow()
  })

  it('says nothing when there is no localStorage at all', () => {
    // Not hypothetical: this test environment is one such place.
    vi.stubGlobal('localStorage', undefined)
    expect(() => markRunStarted('book-1', 'af_heart')).not.toThrow()
    expect(interruptedRun('book-1')).toBeNull()
  })

  it('ignores a corrupt marker instead of trusting it', () => {
    localStorage.setItem('audiobook:run:book-1', 'not json')
    expect(interruptedRun('book-1')).toBeNull()
  })

  it('ignores a marker with no voice, which cannot be resumed correctly', () => {
    localStorage.setItem('audiobook:run:book-1', JSON.stringify({ startedAt: 1 }))
    expect(interruptedRun('book-1')).toBeNull()
  })
})
