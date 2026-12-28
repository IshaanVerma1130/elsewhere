'use client'

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Headphones, Play, Pause, SkipBack, SkipForward, StepBack, StepForward, Volume2, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  chapterRemainingMs,
  nextGeneratedIndex,
  positionToTime,
  slotAwaitingTimings,
  type TimelineSlot,
} from '@/lib/player/timeline'
import { sentenceSkipTarget } from '@/lib/player/sentence-skip'
import { getCachedTimings } from '@/lib/player/timings-client'
import { useRunStore } from '@/stores/runStore'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { useBookSpeed } from '@/hooks/useBookSpeed'
import { useTransportKeys } from '@/hooks/useTransportKeys'
import { useSleepTimer } from '@/hooks/useSleepTimer'
import { useMediaSession } from '@/hooks/useMediaSession'
import { chapterTarget, type MediaInfo } from '@/lib/player/media-session'
import { SleepTimer } from './SleepTimer'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { rememberVoice } from '@/lib/player/voice-client'
import { createPlayClock } from '@/lib/player/play-clock'
import { clientLog } from '@/lib/log/client'
import { funnel } from '@/lib/log/funnel'
import type { ManifestEntry } from '@/lib/player/manifest'
import { useAudiobookPlayer, audioUrl } from '@/hooks/useAudiobookPlayer'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useSynthesisStore } from '@/stores/synthesisStore'
import { usePublishedBarHeight } from '@/hooks/usePublishedBarHeight'
import { ScrollRootContext } from '@/lib/reader/scroll-root'
import { useBookEntries } from './BookEntries'
import { createRefreshThrottle, fetchManifest, REFRESH_THROTTLE_MS } from '@/lib/player/manifest-client'
import { useLocalAudio } from './LocalAudio'
import { useBlobUrls } from '@/hooks/useBlobUrls'
import { ChapterScrubber, formatMs } from './ChapterScrubber'
import { SpeedControl } from './SpeedControl'
import { madePercent } from '@/lib/synthesis/studio-state'
import { readingWordFor } from '@/lib/reader/reading-place'
import {
  RENDITION_PROGRESS_EVENT,
  AUDIO_LOCAL_CLEARED_EVENT,
  type RenditionProgressDetail,
  type LocalClearedDetail,
} from '@/lib/player/rendition-events'

export { REFRESH_THROTTLE_MS }

/** How long narration plays before the reader's pill sinks into the page. */
const PILL_REST_MS = 2500

/** An inline bar outside any stage has nothing to publish its height on. */
const NOWHERE = { current: null }

export function PlayerBar({
  entries,
  providerId,
  initialVoiceId,
  bookId,
  chapterStarts = [],
  ephemeral = false,
  revealed = true,
  initialPosition,
  autoplay = false,
  identity,
  keys = true,
  media,
  placement = 'fixed',
}: {
  entries: ManifestEntry[]
  providerId: string
  initialVoiceId: string
  bookId: string
  /** Chapter boundaries, for "time left" and for the end-of-chapter sleep stop. */
  chapterStarts?: ChapterStart[]
  /**
   * No account behind this one - the public sample. Nothing is saved and
   * no other voice can be fetched, because both would be requests to
   * endpoints that will rightly refuse a visitor with no session.
   */
  ephemeral?: boolean
  /**
   * False keeps the transport out of the DOM entirely while leaving the
   * audio engine running: useAudiobookPlayer creates its two elements with
   * new Audio() in an effect, not as JSX, so nothing about playback depends
   * on this component rendering anything. GlobalPlayer uses it to keep the
   * bar off pages that have no place for it (the landing page, settings,
   * /try, sign-in) while narration carries on.
   */
  revealed?: boolean
  initialPosition: { chunkIndex: number; offsetMs: number }
  /**
   * Start playing as soon as it mounts: the bar was loaded by a click on the
   * text. `'muted'` starts it with the sound off (playerStore.playMuted), for
   * a reader shown at work before anyone has asked to hear it; it may be
   * turned on after mount, which is how a caller holds the start until the
   * reader is in view.
   */
  autoplay?: boolean | 'muted'
  /**
   * What is playing, named, shown across the top of the bar. Given when the
   * page the reader is on is not this book's, so the bar says whose narration
   * it is controlling; on the book's own page the page says it.
   */
  identity?: ReactNode
  /** Space, the arrows, J and K drive the transport. Off where they are the page's own. */
  keys?: boolean
  /**
   * What to tell the OS is playing: lock screen, headset, car display.
   * Absent, the Media Session is left alone.
   */
  media?: MediaInfo
  /**
   * `'fixed'` floats over the foot of the window, as in the app. `'inline'`
   * docks it as a sticky foot at the bottom of the box it is rendered in -
   * a landing stage (components/landing/stage/ReaderStage.tsx) - and
   * publishes its height on that box's scroller instead of the document.
   */
  placement?: 'fixed' | 'inline'
}) {
  const t = useTranslations('player')
  // `entries` is keyed to the voice this page was rendered with
  // (initialVoiceId) and does not update when the listener picks a
  // different voice in the selector below - a different voice is a
  // different set of rendition files, possibly not generated at all.
  // Local state (seeded from the prop, replaced by the refetch in
  // handleVoiceChange) is what lets the timeline - and therefore the
  // actual audio - follow the voice the listener is looking at, instead of
  // silently continuing to play the old voice's audio under the new one's
  // name.
  // Shared with the reader and the running head when a provider is above;
  // this component's own state when it is rendered alone.
  const [liveEntries, setLiveEntries] = useBookEntries(entries, bookId)
  // Reading is the point; the transport gets out of the way on request and
  // stays out until the reader asks for it back.
  // Measured and published so anything floating above the transport can clear
  // it - see usePublishedBarHeight. One height now that the bar no longer
  // collapses, but still measured rather than assumed, because the row wraps
  // at narrow widths.
  //
  // `revealed` is a dependency because a ref changing does not re-run an
  // effect. While the bar is held back there is no element to measure, so the
  // hook publishes 0px and returns; without this dep nothing re-measures when
  // the bar finally mounts, and the page underneath keeps zero bottom padding
  // with the transport floating over its footer.
  const barRef = useRef<HTMLDivElement | null>(null)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  // Away from the book's page (identity given), the bar is there to control
  // narration already under way, not to offer a book: the shelf has its
  // Continue reading for that. So it stays away until this book has played,
  // and never says "No audio yet" over someone else's page.
  const [heard, setHeard] = useState(isPlaying)
  useEffect(() => {
    if (isPlaying) setHeard(true)
  }, [isPlaying])
  const shown = revealed && (!identity || heard)
  const stage = useContext(ScrollRootContext)
  usePublishedBarHeight(barRef, [shown], placement === 'inline' ? (stage ?? NOWHERE) : null)
  const timeline = useLocalTimeline(liveEntries)

  const toggle = usePlayerStore((s) => s.toggle)
  const speed = usePlayerStore((s) => s.speed)
  const setSpeed = usePlayerStore((s) => s.setSpeed)
  const voiceId = usePlayerStore((s) => s.voiceId)
  const setVoice = usePlayerStore((s) => s.setVoice)
  const chunkIndex = usePlayerStore((s) => s.chunkIndex)
  const offsetMs = usePlayerStore((s) => s.offsetMs)
  const seekId = usePlayerStore((s) => s.seekId)
  const play = usePlayerStore((s) => s.play)
  const pause = usePlayerStore((s) => s.pause)

  useBookSpeed(bookId)

  // Exact, because every generated slot's duration was measured from its
  // own encoded frames. This is the number nobody else can give honestly.
  const chapterLeft = chapterRemainingMs(timeline, chapterStarts, chunkIndex, offsetMs)

  /** The last chunk of the chapter being read, for "stop at end of chapter". */
  const lastOfChapter = useMemo(() => {
    const next = chapterStarts.find((c) => c.startIndex > chunkIndex)
    const after = next?.startIndex ?? Infinity
    const within = timeline.slots.filter((s) => s.chunkIndex < after)
    return within.length > 0 ? within[within.length - 1].chunkIndex : null
  }, [chapterStarts, chunkIndex, timeline])
  const setPosition = usePlayerStore((s) => s.setPosition)

  // On a browser-storage deployment the audio never reaches the server, so
  // the element is pointed at a blob URL instead of the audio route. One
  // STABLE url per chunk - see useBlobUrls for why that is not optional.
  //
  // chunkIdAt is memoised on `timeline`, not passed as an inline arrow: this
  // component re-renders on every `offsetMs` update (it subscribes to it for
  // the scrubber), and useBlobUrls builds `resolveSrc` with
  // useCallback([urls, chunkIdAt]) - a fresh arrow here gave `resolveSrc` a
  // new identity on every timeupdate, which fed straight into
  // useAudiobookPlayer's effects and made them re-run that often too.
  const chunkIdAt = useCallback(
    (i: number) => timeline.slots.find((slot) => slot.chunkIndex === i)?.chunkId ?? null,
    [timeline],
  )
  const local = useLocalAudio()
  const { resolveSrc, invalidate } = useBlobUrls({
    store: local.store,
    providerId: local.providerId,
    voiceId: local.voiceId,
    chunkIdAt,
    offsets: [-1, 0, 1, 2],
    around: chunkIndex,
  })

  // A regenerated chunk replaces its bytes while the old object URL still
  // points at the previous recording.
  const lastStored = local.lastStored
  useEffect(() => {
    if (lastStored) invalidate(lastStored)
  }, [lastStored, invalidate])

  // And a chunk this device stops holding - its voice's audio cleared from
  // the studio - must not stay reachable through a URL that still pins the
  // deleted bytes. The held set only shrinks by a clear or a change of
  // voice, and the voice change has already revoked every URL, so dropping
  // whatever left the set is exact.
  const held = local.held
  const prevHeld = useRef(held)
  useEffect(() => {
    for (const chunkId of prevHeld.current) if (!held.has(chunkId)) invalidate(chunkId)
    prevHeld.current = held
  }, [held, invalidate])

  // R12c: UploadQueueHost deletes this book's transit copies once a
  // move-to-cloud reservation settles (and nothing is still actively
  // writing more), then announces it here rather than through React state -
  // the host mounts once from the root layout, nowhere near this
  // component's tree. Every blob URL this bar is holding for the book now
  // points at bytes IndexedDB no longer has, so each held chunk is
  // invalidated directly (not left to the `held`-shrinking effect above,
  // which only fires once local.refresh() has actually re-read the store)
  // and a refresh is asked for so `held` itself catches up to empty.
  const localRef = useRef(local)
  localRef.current = local
  useEffect(() => {
    const onLocalCleared = (event: Event) => {
      const detail = (event as CustomEvent<LocalClearedDetail>).detail
      if (detail?.bookId !== bookId) return
      for (const chunkId of held) invalidate(chunkId)
      localRef.current.refresh()
    }
    window.addEventListener(AUDIO_LOCAL_CLEARED_EVENT, onLocalCleared)
    return () => window.removeEventListener(AUDIO_LOCAL_CLEARED_EVENT, onLocalCleared)
  }, [bookId, held, invalidate])

  // This browser's copy first (a device book, or a passage still on its way
  // to the cloud), then the server's. One rule covers both homes: with the
  // local store enabled for every book (not just browser-storage
  // deployments), resolveSrc alone answers null for any chunk this browser
  // does not hold - which would mean a cloud book never plays at all.
  const resolveAny = useCallback(
    (i: number): string | null => {
      const blob = resolveSrc(i)
      if (blob) return blob
      const slot = timeline.slots.find((s) => s.chunkIndex === i)
      return slot?.storageKey ? audioUrl(slot.storageKey, slot.renditionId) : null
    },
    [resolveSrc, timeline],
  )

  const { globalMs, seekTo, currentRef } = useAudiobookPlayer(
    timeline,
    local.store ? resolveAny : undefined,
  )

  // The funnel's two playback steps, both from audio that really advanced
  // rather than from the Play button being pressed: a press can end in a
  // refused autoplay or a passage still loading, and neither is listening.
  // The server keeps one of each per reader, so a reload that listens again
  // is harmless. The public sample has no account to attribute either to.
  const [playClock] = useState(createPlayClock)
  const firstPlaySent = useRef(false)
  useEffect(() => {
    if (ephemeral) return
    const reached = playClock.tick(globalMs, isPlaying)
    if (!firstPlaySent.current && playClock.playedMs() > 0) {
      firstPlaySent.current = true
      clientLog(funnel('funnel.first_play', { bookId }))
    }
    if (reached) clientLog(funnel('funnel.played_2_minutes', { bookId }))
  }, [globalMs, isPlaying, bookId, ephemeral, playClock])

  useEffect(() => {
    if (!usePlayerStore.getState().voiceId) setVoice(initialVoiceId)
  }, [initialVoiceId, setVoice])

  // Seeded in a layout effect, not during render: a zustand `setState` call
  // is a side effect, and calling it while the function component body runs
  // is impure — React may re-invoke or discard a render (StrictMode's dev
  // double-render, concurrent rendering), and this component is also
  // server-rendered on first load, where the store is a module-level
  // singleton shared by every in-flight request on that Node process. Doing
  // this in an effect instead means it only ever runs client-side, once,
  // after mount. `useLayoutEffect` (rather than `useEffect`) still runs
  // synchronously before the browser paints, so there is no visible flash of
  // position 0.
  //
  // This does NOT avoid a wasted first load of chunk 0: useAudiobookPlayer's
  // chunk-pointing effect is itself a plain useEffect, so it only sees the
  // seeded chunkIndex on its second run regardless of whether the seed above
  // runs as a layout effect or a passive one — verified by spying on
  // setAttribute('src', ...)/load() with each and getting byte-identical
  // output (k0, k1, k1 / three load() calls) either way. Don't "optimize"
  // this to useEffect believing it restores that avoidance; it was never
  // there to begin with.
  const didSeed = useRef(false)
  useLayoutEffect(() => {
    if (didSeed.current) return
    didSeed.current = true
    usePlayerStore.setState({
      chunkIndex: initialPosition.chunkIndex,
      offsetMs: initialPosition.offsetMs,
      // Explicit rather than inherited: the store is a module singleton that
      // is never torn down, so whatever the last book left in isPlaying
      // would otherwise carry over. A click on the text starts playing, but
      // not here - see the autoplay effect below.
      isPlaying: false,
    })
    // Only ever seed once, from the position this bar mounted with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A click on another book's text starts it playing, but only once this
  // browser has said which of its passages it holds. The bar is new, and until
  // IndexedDB answers the timeline reads every passage as not yet generated -
  // so a play that started now would find nothing to play and stop itself.
  const pendingAutoplay = useRef(autoplay === true)
  useEffect(() => {
    if (!pendingAutoplay.current || !local.settled) return
    pendingAutoplay.current = false
    usePlayerStore.getState().play()
  }, [local.settled])
  // The muted start waits for the same answer, and for the caller to ask:
  // it is read when it changes, not only at mount, and it starts once.
  const mutedStarted = useRef(false)
  useEffect(() => {
    if (autoplay !== 'muted' || mutedStarted.current || !local.settled) return
    mutedStarted.current = true
    void usePlayerStore.getState().playMuted()
  }, [autoplay, local.settled])
  const muted = usePlayerStore((s) => s.muted)

  // Initialised to "now", not 0: with 0, the very first passive run of the
  // effect below - which happens on mount, before this ref has ever been
  // written - sees `now - 0` as far larger than the throttle window and
  // saves immediately. That first run can fire with render #1's store
  // values, i.e. before the useLayoutEffect seed above has applied
  // `initialPosition`, which PUTs {chunkIndex:0, offsetMs:0} and wipes
  // whatever was actually saved. Starting the clock at mount time means that
  // stray first run is inside the throttle window instead, and the
  // `didSeed` guard below covers it regardless of timing.
  const lastSaved = useRef(Date.now())
  // The place this bar last told the server, or loaded it at. A tab that
  // only sat there - a second browser, a window behind another - holds the
  // place it opened at, and must not write it over what another device
  // has saved since.
  const told = useRef(`${initialPosition.chunkIndex}:${initialPosition.offsetMs}`)

  useEffect(() => {
    // Never save before the seed above has applied initialPosition: doing
    // so would PUT whatever render the store happened to be in before
    // seeding - at worst {chunkIndex:0, offsetMs:0}, silently overwriting a
    // real saved position.
    if (ephemeral || !didSeed.current) return
    const SAVE_EVERY_MS = 5_000
    const now = Date.now()
    if (now - lastSaved.current < SAVE_EVERY_MS) return
    lastSaved.current = now
    told.current = `${chunkIndex}:${offsetMs}`
    void fetch(`/api/books/${bookId}/position`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chunkIndex, offsetMs, ...readingWordFor(bookId, chunkIndex, offsetMs), ...hintRef.current }),
      // A save that loses a race with navigation is not worth reporting.
    }).catch(() => {})
  }, [bookId, chunkIndex, offsetMs, ephemeral])

  // timeupdate fires ~4x a second; without this the last few seconds before
  // the tab closes would always be lost, which is exactly the moment a
  // listener cares about.
  useEffect(() => {
    const flush = () => {
      // Only on the way OUT. visibilitychange fires in both directions, and
      // a PUT on becoming visible is at best redundant and at worst races
      // the seeding effect on a slow route change - carrying the previous
      // book's position under this book's id. Matches what
      // lib/log/client.ts already does with the same event.
      if (ephemeral || document.visibilityState !== 'hidden') return
      const s = usePlayerStore.getState()
      if (`${s.chunkIndex}:${s.offsetMs}` === told.current) return
      told.current = `${s.chunkIndex}:${s.offsetMs}`
      navigator.sendBeacon?.(
        `/api/books/${bookId}/position`,
        new Blob([JSON.stringify({ chunkIndex: s.chunkIndex, offsetMs: s.offsetMs, ...readingWordFor(bookId, s.chunkIndex, s.offsetMs), ...hintRef.current })], {
          type: 'application/json',
        }),
      )
    }
    document.addEventListener('visibilitychange', flush)
    return () => document.removeEventListener('visibilitychange', flush)
  }, [bookId, ephemeral])

  // The throttle and the visibilitychange beacon above cover "still playing,
  // periodically" and "tab hidden/closed", but neither covers a plain pause:
  // offsetMs only changes on `timeupdate`, which stops firing the instant
  // playback pauses, so if the last periodic save landed inside the 5s
  // throttle window the last few seconds are simply never sent — the effect
  // has nothing to re-run for, since no dependency changes after that. Flush
  // immediately, bypassing the throttle, on the transition to paused.
  const wasPlaying = useRef(isPlaying)
  useEffect(() => {
    if (!ephemeral && wasPlaying.current && !isPlaying) {
      lastSaved.current = Date.now()
      told.current = `${chunkIndex}:${offsetMs}`
      void fetch(`/api/books/${bookId}/position`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chunkIndex, offsetMs, ...readingWordFor(bookId, chunkIndex, offsetMs), ...hintRef.current }),
      }).catch(() => {})
    }
    wasPlaying.current = isPlaying
  }, [isPlaying, bookId, chunkIndex, offsetMs, ephemeral])

  // Refetches the manifest for the chosen voice before the timeline (and
  // therefore the actual audio element) switches to it - see the comment on
  // `liveEntries` above. `requestedVoice` guards against a stale response
  // clobbering a newer selection when the listener changes voice again
  // before the first fetch resolves. `playingVoiceId` tracks which voice
  // `liveEntries` actually reflects, so a failed fetch has something correct
  // to fall back to.
  const requestedVoice = useRef(initialVoiceId)
  const [playingVoiceId, setPlayingVoiceId] = useState(initialVoiceId)
  // The voice is chosen in the Audio Studio, which writes the store; the
  // player follows it here. Not the store's setVoice: the Studio already
  // called it, which is how the offset was zeroed at the moment of choice.
  const followVoice = useCallback(
    (nextVoiceId: string) => {
      // Persisted so the SERVER renders this book in this voice next time.
      // Progress and the manifest are both keyed by (provider, voice), and
      // while the choice lived only here every reload asked for the
      // provider default and reported a fully generated book as empty.
      rememberVoice(bookId, nextVoiceId)
      requestedVoice.current = nextVoiceId
      void fetchManifest(bookId, nextVoiceId)
        .then((nextEntries) => {
          // A newer selection has since superseded this one - drop it.
          if (requestedVoice.current !== nextVoiceId) return
          // Re-zero HERE, not only in setVoice at click time. setVoice does
          // zero the offset, but the old element keeps playing for as long
          // as this fetch takes and its timeupdate puts the old position
          // straight back - and `slot` has not changed yet, so the seeking
          // effect does not re-run and nothing corrects it. When the new
          // entries finally land, `slot` changes and that effect runs with
          // the OLD voice's offset against the NEW voice's recording, which
          // is a different length: 24s into a 21s chunk clamps to the end
          // and the chunk instantly `ended`s and skips.
          //
          // Load-bearing that this sits in the same synchronous block as
          // setLiveEntries: the store write is synchronous while React's
          // re-render is a microtask, and a timeupdate is a DOM event that
          // cannot run before pending microtasks flush. So the render that
          // reads the new timeline is guaranteed to read offsetMs 0 with it.
          setPosition(usePlayerStore.getState().chunkIndex, 0)
          setLiveEntries(nextEntries)
          setPlayingVoiceId(nextVoiceId)
        })
        .catch(() => {
          // The refetch failed (network error or non-ok response): the
          // store and the selector must not keep claiming a voice whose
          // audio never arrived while liveEntries - and therefore the
          // actual audio element - stays on the old one. Snap both back to
          // the voice liveEntries actually reflects so the two cannot
          // disagree.
          if (requestedVoice.current !== nextVoiceId) return
          requestedVoice.current = playingVoiceId
          setVoice(playingVoiceId)
        })
    },
    [bookId, setVoice, setPosition, playingVoiceId],
  )

  // Without this, removing the player's own picker would have left a voice
  // chosen in the Studio renaming the audio without changing it: the store
  // said the new voice while liveEntries - and so the element - kept
  // playing the old one. On a failed switch followVoice puts the store back
  // to requestedVoice, so this does not fire again.
  //
  // Only for the book the store is carrying, and never in the sample: every
  // bar reads the one store, and on /try the sample's bar sits beside the
  // signed-in reader's own. Each followed the other's voice, back and forth
  // without end when both refetches failed, and the real book was saved on
  // the server under the sample's voice.
  useEffect(() => {
    if (!voiceId || voiceId === requestedVoice.current || ephemeral) return
    const carrying = usePlayerStore.getState().book?.bookId
    if (carrying && carrying !== bookId) return
    followVoice(voiceId)
  }, [voiceId, followVoice, ephemeral, bookId])

  // Audio generated while this page is open is otherwise invisible:
  // `liveEntries` is seeded once from the server-rendered prop and, before
  // this, was only ever replaced by the voice-change refetch above. With a
  // freshly ingested book (one chunk generated, hundreds not) the listener
  // would press Generate, press Play, hear that one chunk, and watch the
  // player pause at the end of it while the rest of the book was being
  // written behind it - recoverable only by a reload, which also throws away
  // the Kokoro model warm-up. The Scrubber's shaded "not yet generated"
  // bands exist for exactly this scenario; this is what keeps them honest.
  //
  // Refs rather than deps: re-subscribing the listener on every voice change
  // or timeline update would drop a pending refresh on the floor.
  const playingVoiceRef = useRef(playingVoiceId)
  const allGenerated = useMemo(() => timeline.slots.every((s) => s.generated), [timeline])
  const allGeneratedRef = useRef(allGenerated)
  useEffect(() => {
    playingVoiceRef.current = playingVoiceId
    allGeneratedRef.current = allGenerated
  }, [playingVoiceId, allGenerated])

  const refreshRef = useRef<ReturnType<typeof createRefreshThrottle> | null>(null)
  useEffect(() => {
    const refresh = createRefreshThrottle(() => {
      const voice = playingVoiceRef.current
      void fetchManifest(bookId, voice)
        .then((nextEntries) => {
          // A voice change started while this was in flight; it owns
          // liveEntries and will set them itself. Writing this voice's
          // entries now would swap the audio back under the new voice's
          // name - the exact confusion `playingVoiceId` exists to prevent.
          if (requestedVoice.current !== voice) return
          setLiveEntries(nextEntries)
        })
        // A dropped refresh is not worth reporting: the next progress
        // event schedules another, and the player keeps playing what it
        // already knows about in the meantime.
        .catch(() => {})
    })
    const onRenditionProgress = (event: Event) => {
      const detail = (event as CustomEvent<RenditionProgressDetail>).detail
      // Another book's panel, in another tab sharing this origin.
      if (detail?.bookId !== bookId) return
      // Audio deleted: the timeline is wrong now, however complete it was.
      if (detail.removed) {
        refresh.now()
        return
      }
      // Nothing left to learn: every slot already has audio.
      if (allGeneratedRef.current) return
      refresh.request()
    }
    refreshRef.current = refresh
    window.addEventListener(RENDITION_PROGRESS_EVENT, onRenditionProgress)
    return () => {
      window.removeEventListener(RENDITION_PROGRESS_EVENT, onRenditionProgress)
      refresh.cancel()
      refreshRef.current = null
    }
  }, [bookId])

  // The throttle above is right for a burst of progress events and wrong for
  // the passage the listener is about to reach: the audio is here, its word
  // timings are not, and the underline would wait out the window. Ask now,
  // once per passage.
  const chasedTimings = useRef(new Set<string>())
  useEffect(() => {
    chasedTimings.current.clear()
  }, [playingVoiceId])
  useEffect(() => {
    const waiting = slotAwaitingTimings(timeline, chunkIndex, chasedTimings.current)
    if (!waiting) return
    chasedTimings.current.add(waiting.chunkId)
    refreshRef.current?.now()
  }, [timeline, chunkIndex])

  // The studio belongs to the book whose page is open; offering it from the
  // bar of a different book would open the wrong one.
  const openStudio = useSynthesisStore((st) => (st.handle?.bookId === bookId ? st.handle.openStudio : undefined))
  const anyAudio = timeline.slots.some((s) => s.generated)
  // A comic has no words to narrate: the dock offers no way to listen, and
  // the Studio says why when it is opened from the bar.
  const unnarratable = useSynthesisStore((st) => st.handle?.bookId === bookId && Boolean(st.handle.unnarratable))

  /**
   * What the shelf will show for this book, kept current for whichever of
   * the three save paths fires - including the beacon, which reads refs
   * rather than this render's closure.
   */
  const hintRef = useRef<{ chapterTitle: string | null; remainingMs: number | null }>({
    chapterTitle: null,
    remainingMs: null,
  })
  hintRef.current = {
    chapterTitle: chapterAt(chapterStarts, chunkIndex)?.title ?? null,
    remainingMs: chapterLeft,
  }

  // The bar is keyed on its book, so a different book unmounts this one -
  // and the place left behind is the last one it reported, which is not what
  // the store holds by then. Saved on the way out, and only if the listener
  // actually moved: opening a book is not listening to it.
  const latestPosition = useRef({ chunkIndex, offsetMs })
  latestPosition.current = { chunkIndex, offsetMs }
  useEffect(
    () => () => {
      if (ephemeral || !didSeed.current) return
      const at = latestPosition.current
      if (`${at.chunkIndex}:${at.offsetMs}` === told.current) return
      navigator.sendBeacon?.(
        `/api/books/${bookId}/position`,
        new Blob([JSON.stringify({ ...at, ...readingWordFor(bookId, at.chunkIndex, at.offsetMs), ...hintRef.current })], { type: 'application/json' }),
      )
    },
    // Only on leaving: the closure reads refs, so nothing here may re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookId, ephemeral],
  )

  /** The chapter under a point on the timeline, for the scrubber's hover label. */
  const chapterAtMs = useCallback(
    (ms: number) => {
      const slot = timeline.slots.find((x) => ms >= x.startMs && ms < x.startMs + x.durationMs)
      return slot ? (chapterAt(chapterStarts, slot.chunkIndex)?.title ?? null) : null
    },
    [timeline, chapterStarts],
  )

  const sleep = useSleepTimer(lastOfChapter)

  // Wired to the same actions the buttons call, so a key and a press can
  // never drift apart. Nudges are 15 seconds, the interval every player
  // in the world uses and the one a listener's thumb expects.
  // A sentence's timings, when this browser already holds them - the reader
  // fetched them to light the words. Absent, the skip falls back to the
  // same character estimate the highlight uses, so the two still agree.
  const timingsFor = useCallback(
    (slot: TimelineSlot) => (slot.hasTimings ? (getCachedTimings(slot.chunkId, playingVoiceId) ?? null) : null),
    [playingVoiceId],
  )
  const skipSentence = (dir: 1 | -1) => {
    const to = sentenceSkipTarget(timeline, { chunkIndex, offsetMs }, dir, timingsFor)
    if (to) setPosition(to.chunkIndex, to.offsetMs)
  }
  const canNextSentence = sentenceSkipTarget(timeline, { chunkIndex, offsetMs }, 1, timingsFor) !== null

  // Wired to the same actions the buttons call, so a key and a press can
  // never drift apart: the arrows move a sentence, J/K and [ ] a chapter.
  useTransportKeys({
    toggle,
    back: () => skipSentence(-1),
    forward: () => skipSentence(1),
    previous: () => jumpChapter(-1),
    next: () => jumpChapter(1),
  }, keys)

  const step = (delta: number) => {
    const target = chunkIndex + delta
    if (delta > 0) {
      const next = nextGeneratedIndex(timeline, target)
      if (next !== null) setPosition(next, 0)
      return
    }
    // Backwards has no helper: walk down to the nearest generated chunk.
    for (let i = target; i >= 0; i -= 1) {
      const slot = timeline.slots.find((s) => s.chunkIndex === i)
      if (slot?.generated) {
        setPosition(i, 0)
        return
      }
    }
  }

  // "Previous" restarts the chapter unless the listener is already at its
  // start. A book with no chapters falls back to passages.
  const chapter = chapterAt(chapterStarts, chunkIndex)
  const chapterFirst = chapter ? nextGeneratedIndex(timeline, chapter.startIndex) : null
  const chapterStartMs = chapterFirst === null ? 0 : positionToTime(timeline, chapterFirst, 0)
  const jumpChapter = (dir: 1 | -1) => {
    const to = chapterTarget(chapterStarts, timeline, chunkIndex, globalMs - chapterStartMs, dir)
    if (to !== null) setPosition(to, 0)
    else step(dir)
  }
  useMediaSession({
    media: media ?? null,
    chapterTitle: chapter?.title ?? null,
    isPlaying,
    globalMs,
    totalMs: timeline.totalMs,
    speed,
    seekId,
    element: currentRef,
    actions: { play, pause, seekTo, previousLine: () => skipSentence(-1), nextLine: () => skipSentence(1) },
  })

  // The card: the full controls, opened from the pill and closed by Esc, a
  // press outside it, or its own chevron.
  const [expanded, setExpanded] = useState(false)

  // While narration plays on the book's own page, the pill sinks into the
  // page after a moment and comes back to a pointer, a tap or focus.
  // Opacity only: nothing moves, least of all the text.
  const resting = useReaderChrome((s) => s.resting)
  const setResting = useReaderChrome((s) => s.setResting)
  const [wakes, setWakes] = useState(0)
  // Never while silenced: Listen is what the pill is there to offer.
  const restable = isPlaying && !expanded && !identity && !muted
  useEffect(() => {
    if (!restable) {
      setResting(false)
      return
    }
    const t = setTimeout(() => setResting(true), PILL_REST_MS)
    return () => clearTimeout(t)
    // `resting` is here because the menu button can wake the pill from
    // outside, and the timer must start again when it does.
  }, [restable, wakes, resting, setResting])
  // Never left set behind: the menu button reads it, and this bar can
  // unmount while resting.
  useEffect(() => () => useReaderChrome.getState().setResting(false), [])
  const wake = useCallback(() => {
    setResting(false)
    setWakes((n) => n + 1)
  }, [setResting])
  // A tap on the resting pill only brings it back; it must not also pause.
  const swallowClick = useRef(false)
  useEffect(() => {
    if (!expanded) return
    const away = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setExpanded(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded])

  // A run making THIS book's audio, said in the pill where the time left
  // would be: the pill is the one place on the page that still shows
  // anything about audio while the reader reads.
  // Counted as the Studio counts it - the larger of the run's tally and
  // what this browser holds - so the two never show different numbers.
  const generatedHere = useMemo(() => timeline.slots.filter((s) => s.generated).length, [timeline])
  const making = useRunStore((r) =>
    r.bookId === bookId && r.phase !== 'idle' && r.total > 0 ? madePercent(Math.max(r.ready, generatedHere), r.total) : null,
  )

  // Held back by the caller, or off the book's page before it has played:
  // render nothing at all, after every hook above has run. See `revealed`.
  if (!shown) return null

  const chapterTitle = chapter?.title ?? ''
  const pillTitle = identity ? (media?.title ?? chapterTitle) : chapterTitle
  const pillMeta =
    making !== null
      ? t('bar.making', { percent: making })
      : chapterLeft !== null
        ? t('bar.minutesLeft', { minutes: Math.max(1, Math.round(chapterLeft / 60_000)) })
        : ''
  const chapterNumber = chapter ? chapterStarts.indexOf(chapter) + 1 : 0

  // Floats at the foot of the page, over the text and never displacing it.
  // On a phone it sits left; in the reader it stops short of the menu
  // button (see globals.css). The pill is held to the dock's width, or its
  // title's full length decides it and it runs off the screen.
  //
  // Inline, it is the foot of its box instead: sticky to the bottom of the
  // box's scroller, centred, over a fade of the ground so the last line goes
  // under softly. The strip itself lets clicks through to the text.
  const DOCK =
    placement === 'inline'
      ? 'm-transport pointer-events-none sticky bottom-0 z-40 flex flex-col items-center gap-2 bg-[linear-gradient(to_top,var(--ground)_55%,transparent)] px-3 pb-3 pt-8 [&>*]:pointer-events-auto'
      : 'm-transport fixed bottom-[var(--float-bottom)] left-4 z-40 flex max-w-[calc(100vw-2rem)] flex-col items-start gap-2 md:left-1/2 md:max-w-[calc(100vw-2rem)] md:-translate-x-1/2 md:items-center'
  const PILL =
    'glass flex h-12 min-w-0 max-w-full items-center gap-2 pl-1.5 pr-1.5 shadow-float transition-opacity duration-700 ease-[var(--ease-out)] data-[resting]:opacity-20 data-[resting]:hover:opacity-100 data-[resting]:has-[:focus-visible]:opacity-100 data-[resting]:duration-1000'

  // Nothing to play yet. One way forward - the Studio - rather than a Play
  // button that does nothing, and never a second voice picker: the voice is
  // chosen where the audio is made.
  if (!anyAudio && unnarratable) return null
  if (!anyAudio) {
    const reason = local.blocked
      ? t('bar.blocked')
      : local.unavailable
        ? t('bar.unavailable')
        : null
    return (
      <div ref={barRef} data-chrome data-tour="player" className={DOCK}>
        {/* Nothing is claimed until this browser has been asked what it
            holds - otherwise every visit opened on "No audio yet" and then
            contradicted itself a moment later. */}
        {!local.settled ? (
          <span className="sr-only">{t('bar.checking')}</span>
        ) : reason ? (
          <p role="status" className="m-fade max-w-[22rem] rounded-float border border-rule bg-ground px-4 py-2.5 font-text text-xs leading-snug text-ink-soft shadow-float">
            {reason}
          </p>
        ) : openStudio ? (
          <button
            type="button"
            onClick={openStudio}
            className="glass press m-fade inline-flex h-11 items-center gap-2 px-5 font-text text-sm font-semibold shadow-float focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <Headphones aria-hidden className="h-4 w-4" />
            {t('bar.listenToBook')}
          </button>
        ) : (
          <p className="m-fade rounded-control border border-rule bg-ground px-4 py-2 font-text text-xs text-ink-soft">
            {t('bar.noAudio')}
          </p>
        )}
      </div>
    )
  }

  // While the narration plays silenced, the one control it needs is the
  // sound: this is the play button's place, and it turns the sound on
  // (starting the narration too, if it is not already going).
  const listen = () => {
    const s = usePlayerStore.getState()
    s.setMuted(false)
    if (!s.isPlaying) s.play()
  }
  const playButton = (large: boolean) =>
    muted ? (
      <button
        type="button"
        aria-label={t('bar.listenWithSound')}
        onClick={listen}
        className={`press inline-flex shrink-0 items-center gap-1.5 rounded-control px-3 font-text text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] ${
          large ? 'glass h-12' : 'h-9 bg-[color-mix(in_oklab,currentColor_14%,transparent)]'
        }`}
      >
        <Volume2 aria-hidden className="h-4 w-4" />
        {t('bar.listen')}
      </button>
    ) : (
    <button
      type="button"
      aria-label={isPlaying ? t('bar.pause') : t('bar.play')}
      data-tip={isPlaying ? t('bar.pauseTip') : t('bar.playTip')}
      data-tip-side="top"
      onClick={toggle}
      className={`relative grid shrink-0 place-items-center rounded-control transition-transform duration-200 ease-[var(--ease-out)] hover:scale-105 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] ${
        large ? 'glass h-12 w-12' : 'h-9 w-9 bg-[color-mix(in_oklab,currentColor_14%,transparent)]'
      }`}
    >
      {/* Both glyphs are always drawn and trade places, so the change reads
          as the same control turning over rather than a swap. */}
      <Pause
        aria-hidden
        className={`absolute h-[18px] w-[18px] transition-[opacity,scale,rotate] duration-300 ease-[var(--ease-out)] ${
          isPlaying ? 'scale-100 rotate-0 opacity-100' : 'scale-50 -rotate-90 opacity-0'
        }`}
      />
      <Play
        aria-hidden
        className={`absolute ml-0.5 h-[18px] w-[18px] transition-[opacity,scale,rotate] duration-300 ease-[var(--ease-out)] ${
          isPlaying ? 'scale-50 rotate-90 opacity-0' : 'scale-100 rotate-0 opacity-100'
        }`}
      />
    </button>
    )

  const ICON_BTN =
    'press grid h-10 w-10 shrink-0 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

  return (
    <div ref={barRef} data-chrome data-tour="player" className={DOCK}>
      {expanded ? (
        <section
          role="dialog"
          aria-modal="false"
          aria-label={t('bar.player')}
          data-dismissable
          className="m-pop relative w-[min(26rem,calc(100vw-1.5rem))] rounded-float border border-rule bg-ground p-4 text-ink shadow-float"
        >
          {/* Closes the controls back to the pill, from the corner a close always sits in. */}
          <button
            type="button"
            aria-label={t('bar.closeControls')}
            onClick={() => setExpanded(false)}
            className="press absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
          {identity ? <div className="-mx-4 -mt-2 mb-2 pr-10">{identity}</div> : null}
          <div className={`flex items-center justify-between gap-3 ${identity ? '' : 'pr-8'}`}>
            <p className="min-w-0 truncate font-text text-sm font-semibold">{chapterTitle}</p>
            <div className="flex shrink-0 items-center gap-2">
              {chapterNumber > 0 ? (
                <span className="font-band text-xs text-ink-faint tnum">
                  {t('bar.chapterOf', { number: String(chapterNumber), total: String(chapterStarts.length) })}
                </span>
              ) : null}
            </div>
          </div>

          <div className="mt-3">
            <ChapterScrubber timeline={timeline} starts={chapterStarts} globalMs={globalMs} onSeek={seekTo} />
          </div>

          <div className="mt-2 flex items-center justify-center gap-1.5">
            <button type="button" aria-label={t('bar.previousChapter')} data-tip={t('bar.previousChapterTip')} data-tip-side="top" onClick={() => jumpChapter(-1)} className={ICON_BTN}>
              <SkipBack aria-hidden className="h-[18px] w-[18px]" />
            </button>
            <button type="button" aria-label={t('bar.previousSentence')} data-tip={t('bar.previousSentenceTip')} data-tip-side="top" onClick={() => skipSentence(-1)} className={ICON_BTN}>
              <StepBack aria-hidden className="h-5 w-5" />
            </button>
            {playButton(true)}
            <button
              type="button"
              aria-label={canNextSentence ? t('bar.nextSentence') : t('bar.nextSentenceUnmade')}
              data-tip={canNextSentence ? t('bar.nextSentenceTip') : t('bar.notMadeYet')}
              data-tip-side="top"
              disabled={!canNextSentence}
              onClick={() => skipSentence(1)}
              className={ICON_BTN}
            >
              <StepForward aria-hidden className="h-5 w-5" />
            </button>
            <button type="button" aria-label={t('bar.nextChapter')} data-tip={t('bar.nextChapterTip')} data-tip-side="top" onClick={() => jumpChapter(1)} className={ICON_BTN}>
              <SkipForward aria-hidden className="h-[18px] w-[18px]" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <div className="w-[5.5rem]">
              <SpeedControl value={speed} onChange={setSpeed} compact />
            </div>
            <SleepTimer
              setting={sleep.setting}
              remainingMs={sleep.remainingMs}
              onSet={sleep.set}
              canStopAtChapter={lastOfChapter !== null}
            />
            {openStudio ? (
              <button
                type="button"
                onClick={() => {
                  setExpanded(false)
                  openStudio()
                }}
                className="press inline-flex h-8 items-center gap-1.5 rounded-control border border-rule px-3 font-text text-xs text-ink-soft hover:border-rule-strong hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                <Headphones aria-hidden className="h-3.5 w-3.5" />
                {t('bar.audioSettings')}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <div
        className={PILL}
        data-resting={resting || undefined}
        onPointerDownCapture={(e) => {
          if (!resting) return
          if (e.pointerType !== 'mouse') swallowClick.current = true
          wake()
        }}
        onClickCapture={(e) => {
          if (!swallowClick.current) return
          swallowClick.current = false
          e.preventDefault()
          e.stopPropagation()
        }}
        onFocusCapture={wake}
      >
        {playButton(false)}
        <button
          type="button"
          aria-label={t('bar.showControls')}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 items-baseline gap-2 rounded-control py-1 pl-1 pr-3 text-left font-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <span className="hidden min-w-0 max-w-[16rem] truncate text-[13px] font-semibold min-[360px]:inline">{pillTitle}</span>
          {pillMeta ? (
            <span className="shrink-0 whitespace-nowrap text-xs opacity-80 tnum">{pillMeta}</span>
          ) : (
            <span className="shrink-0 text-xs opacity-80 tnum">{formatMs(globalMs)}</span>
          )}
        </button>
      </div>
    </div>
  )
}
