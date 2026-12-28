'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  positionToTime, timeToPosition, nextGeneratedIndex, type Timeline,
} from '@/lib/player/timeline'
import { usePlayerStore } from '@/stores/playerStore'
import { clientLog } from '@/lib/log/client'
import { setNarrationClock } from '@/lib/player/clock'
import { GeneratedAudioEngine, type ResolveSrc } from '@/lib/player/generated-audio-engine'

export type { ResolveSrc }

/**
 * Storage keys contain slashes, and a slash inside a single dynamic segment
 * would be read as extra path segments and miss the route entirely.
 */
export function audioUrl(storageKey: string, renditionId?: string | null): string {
  // A key that is already a path is served as one. The public sample is
  // static files under /sample, reachable without an account - which is
  // the whole point of it - while every real rendition goes through the
  // route that checks who is asking.
  if (storageKey.startsWith('/')) return storageKey
  const path = `/api/audio/${encodeURIComponent(storageKey)}`
  // Versioned, because the path is NOT. renditionKey() is derived from
  // (chunk, provider, voice), so regenerating a book writes new bytes to the
  // same URL - while the route serves it `immutable` for a year. The browser
  // then never asks again and plays the old audio indefinitely. The route
  // ignores this parameter; it exists purely to make the URL change when the
  // content does.
  return renditionId ? `${path}?v=${encodeURIComponent(renditionId)}` : path
}

/** Today's behaviour: a URL against the audio route, versioned by rendition. */
function defaultResolveSrc(timeline: Timeline): ResolveSrc {
  return (chunkIndex) => {
    const slot = timeline.slots.find((s) => s.chunkIndex === chunkIndex)
    return slot?.generated && slot.storageKey ? audioUrl(slot.storageKey, slot.renditionId) : null
  }
}

/**
 * The player: where the listener is, and what happens at the edges of the
 * audio there is. The store holds the position; this hook keeps a narration
 * engine in step with it and writes back what the engine reports.
 *
 * The engine owns the medium (see lib/player/narration-engine.ts). What
 * stays here is everything that is the same whatever makes the sound:
 * stepping over chunks with no audio, pausing where there is nothing
 * ahead, knowing the book is finished, and the log. Today the engine is
 * always GeneratedAudioEngine, two <audio> elements playing generated files.
 *
 * Every effect below calls the engine on the same dependencies the element
 * code had when it lived here, and that is deliberate: when each call
 * happens is most of what makes playback behave, and the engine is written
 * to be called that often.
 */
export function useAudiobookPlayer(timeline: Timeline, resolveSrc?: ResolveSrc) {
  /*
    Injected so this hook never learns what a Blob is.

    Both implementations return a STABLE string per chunk, and that is not a
    detail: the engine uses the `src` string as an IDENTITY CHECK, most
    importantly in its stale-timeupdate guard. createObjectURL returns a
    different string on every call, so a resolver that minted one per call
    would make that comparison permanently unequal - every timeupdate
    discarded, and the scrubber frozen while audio plays. See
    hooks/useBlobUrls.ts.
  */
  const resolve = useMemo(
    () => resolveSrc ?? defaultResolveSrc(timeline),
    [resolveSrc, timeline],
  )
  // The store is read live, not through a render's closure: a seek reaches
  // the store at once and the engine only after the re-render, and the
  // engine needs the store's side of that race. See its onTime.
  const [engine] = useState(
    () => new GeneratedAudioEngine({ intendedChunk: () => usePlayerStore.getState().chunkIndex }),
  )

  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const offsetMs = usePlayerStore((s) => s.offsetMs)
  const seekId = usePlayerStore((s) => s.seekId)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const speed = usePlayerStore((s) => s.speed)
  const muted = usePlayerStore((s) => s.muted)
  const setPosition = usePlayerStore((s) => s.setPosition)
  const setOffset = usePlayerStore((s) => s.setOffset)
  const pause = usePlayerStore((s) => s.pause)
  const markFinished = usePlayerStore((s) => s.markFinished)

  const slot = useMemo(
    () => timeline.slots.find((s) => s.chunkIndex === chunkIndex) ?? null,
    [timeline, chunkIndex],
  )
  const nextSlot = useMemo(() => {
    const i = nextGeneratedIndex(timeline, chunkIndex + 1)
    return i === null ? null : timeline.slots.find((s) => s.chunkIndex === i) ?? null
  }, [timeline, chunkIndex])

  useEffect(() => {
    engine.open()
    // Reads the engine live: the element that is playing changes at every
    // passage boundary.
    setNarrationClock(() => engine.now())
    return () => {
      setNarrationClock(null)
      engine.close()
    }
  }, [engine])

  // Declared before every effect that calls the engine, so in any commit
  // those calls see this render's timeline and resolver.
  useEffect(() => {
    engine.load({ timeline, resolve })
  }, [engine, timeline, resolve])

  useEffect(() => {
    engine.seek({ chunkIndex, offset: offsetMs })
    // offsetMs intentionally excluded: including it would re-seek the element
    // on every timeupdate, which is what produces stuttering playback.
    // seekId is what stands in for it: it moves on a seek (setPosition) and
    // never on playback (setOffset), so a click on a later line of the
    // passage already playing reaches the element instead of being
    // overwritten by the next timeupdate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, resolve, seekId])

  useEffect(() => {
    engine.prepare(nextSlot ? nextSlot.chunkIndex : null)
  }, [engine, nextSlot, resolve])

  useEffect(() => {
    engine.setMuted(muted)
  }, [engine, muted])

  useEffect(() => {
    engine.setRate(speed)
    // `slot` is included, not just `speed`: each passage is a load() into
    // the element, and load() puts playbackRate back to its default. This
    // effect otherwise only reruns when the user changes speed again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speed, slot])

  useEffect(() => {
    if (isPlaying) {
      /**
       * Press play with nothing loaded here, and go to where the audio is.
       *
       * The position can legitimately point at a chunk this timeline does
       * not contain. Chunk indices are numbered across the whole book, and
       * the timeline holds only the narrated part of it - this book's body
       * starts at 27, because the twenty-seven before it are the cover, the
       * copyright page and the contents. A saved position of 0, which is
       * also the default for a book never opened, therefore resolves to no
       * slot at all: the element is never given a src and Play does
       * nothing, silently, with no way to tell it apart from broken audio.
       *
       * The same branch covers the ordinary case of pressing play on a
       * chunk that simply has not been generated yet, and it is the rule
       * the rest of the player already follows - seekTo resolves into a gap
       * this way, and so does the end of a chunk.
       */
      if (!slot?.generated) {
        const next = nextGeneratedIndex(timeline, chunkIndex)
        if (next === null) {
          // Nothing in the book has audio. Pausing keeps the button honest
          // rather than leaving it showing Pause over silence.
          pause()
          return
        }
        setPosition(next, 0)
        return
      }
      // `resolve` is a dependency so that this runs again once a source
      // that was still being read exists (the engine answers `waiting`
      // until then), and `slot` so that the passage loaded at a boundary is
      // started. Neither re-run is a press: only a start is
      // logged, once per real transition rather than once per chunk
      // transition, which must not multiply the log by 448 chunks.
      if (engine.play() === 'started') {
        clientLog({ level: 'info', event: 'player.play', chunkIndex })
      }
    } else if (engine.pause()) {
      clientLog({ level: 'info', event: 'player.pause', chunkIndex })
    }
  }, [engine, isPlaying, slot, pause, chunkIndex, timeline, setPosition, resolve])

  useEffect(
    () =>
      engine.listen({
        onStarted: () => usePlayerStore.getState().reportStarted(),
        // The engine is already retrying; this is the trace of what the
        // medium was doing when it stuck, which is all a phone leaves.
        onStall: ({ chunkIndex: stuck, attempt, readyState, networkState }) =>
          clientLog({ level: 'warn', event: 'player.stalled', chunkIndex: stuck, attempt, readyState, networkState }),
        onProgress: ({ offset }) => {
          // The store's offset is the single source of truth for "where are
          // we", so it has to track real playback, not just seeks. Without
          // this, globalMs freezes at the last seek and both the scrubber
          // and the saved resume position silently stop moving while audio
          // plays.
          setOffset(offset)
        },
        onEnded: ({ chunkIndex: ended, next }) => {
          const last = timeline.slots[timeline.slots.length - 1]
          if (last && ended === last.chunkIndex) {
            // The end of the book. NOT the same question as "is there a
            // generated chunk after this one", which is also true of a
            // half-made book, a failed chunk and a seek past the generated
            // edge.
            markFinished()
          }
          if (next === null) {
            pause()
            return
          }
          if (next === ended + 1) {
            clientLog({ level: 'info', event: 'player.chunk.advanced', chunkIndex: next })
          } else {
            clientLog({
              level: 'info',
              event: 'player.chunk.skipped',
              chunkIndex: next,
              skipped: next - (ended + 1),
            })
          }
          setPosition(next, 0)
        },
        onError: ({ chunkIndex: failed, next, error }) => {
          if (error.kind === 'start') {
            // pause() brings the store back in line with the fact that
            // playback did not actually start, and console.error keeps the
            // error visible for debugging without re-triggering the runtime
            // error overlay an unhandled rejection would.
            //
            // A muted start being refused is expected, not a fault: the
            // landing's hero asks for one on every visit, and the browser's
            // autoplay policy or Low Power Mode turns it down. Logged at
            // info and kept off the console, so it does not read as an error.
            const expected = usePlayerStore.getState().muted
            pause()
            const err = error.cause
            clientLog({
              level: expected ? 'info' : 'error',
              event: 'player.play.failed',
              chunkIndex: failed,
              err: {
                name: err instanceof Error ? err.name : 'Error',
                message: err instanceof Error ? err.message : String(err),
              },
            })
            if (!expected) console.error('Playback failed to start', err)
            return
          }
          // The only trace a failed chunk otherwise leaves. Depending on
          // networkState the failure surfaces either as a play() rejection
          // (player.play.failed, which does not say which file) or as
          // nothing at all - silent audio with an empty /logs. Bounded at
          // one event per failing chunk, i.e. the same order as
          // player.chunk.advanced, well inside the volume budget.
          clientLog({
            level: 'error',
            event: 'player.chunk.load.failed',
            chunkIndex: failed,
            mediaErrorCode: error.mediaErrorCode,
          })
          if (next === null) {
            pause()
            return
          }
          setPosition(next, 0)
        },
      }),
    [engine, timeline, setPosition, setOffset, pause, markFinished],
  )

  const seekTo = useCallback(
    (globalMs: number) => {
      const p = timeToPosition(timeline, globalMs)
      const targetSlot = timeline.slots.find((s) => s.chunkIndex === p.chunkIndex)

      clientLog({ level: 'info', event: 'player.seek', chunkIndex: p.chunkIndex })

      if (targetSlot && !targetSlot.generated) {
        // The scrubber renders ungenerated regions as a distinct shaded
        // range, so landing on one is a real destination the listener chose,
        // not an error - but there is no audio there to seek an element to.
        // Step over it to the next chunk that has audio, the same way the
        // end of a chunk does, so what plays always matches what the
        // scrubber shows instead of leaving the previous chunk's stale
        // audio running under the new position.
        const next = nextGeneratedIndex(timeline, p.chunkIndex)
        if (next !== null) {
          clientLog({
            level: 'info',
            event: 'player.chunk.skipped',
            chunkIndex: next,
            skipped: next - p.chunkIndex,
          })
        }
        if (next === null) {
          // Nothing generated between here and the end of the book: there
          // is nothing to step to. Land the scrubber where the listener
          // actually dropped it (not silently snapping elsewhere) but stop
          // playback rather than leaving a stale, unrelated chunk playing
          // under a position that has no audio of its own.
          setPosition(p.chunkIndex, p.offsetMs)
          pause()
          return
        }
        setPosition(next, 0)
        return
      }

      setPosition(p.chunkIndex, p.offsetMs)
      // A seek inside the current chunk leaves `slot` identical, so the
      // seek effect only re-runs through seekId, where a move inside the
      // seek tolerance would be ignored. Move the engine here instead. A
      // cross-chunk seek is left to that effect, which must set currentTime
      // only after swapping src and calling load().
      if (p.chunkIndex === chunkIndex) {
        engine.seek({ chunkIndex: p.chunkIndex, offset: p.offsetMs }, { exact: true })
      }
    },
    [engine, timeline, setPosition, chunkIndex, pause],
  )

  const globalMs = positionToTime(timeline, chunkIndex, offsetMs)

  // No `elapsedMs`: it was a second copy of the store's offset, written on
  // every timeupdate and read by nobody. PlayerBar destructures only
  // { globalMs, seekTo }, and ReaderWithHighlight deliberately reads the
  // store instead. A duplicate of the truth sitting in a public API is just
  // waiting for someone to use it and disagree.
  //
  // The element is returned for the tests, which drive the real element,
  // and for the Media Session, which re-states the position whenever the
  // element loads a new passage.
  return { currentRef: engine.currentRef, globalMs, seekTo }
}
