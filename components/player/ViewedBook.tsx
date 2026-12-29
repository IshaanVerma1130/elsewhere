'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePlayerStore, type LoadedBook, type PlayerState } from '@/stores/playerStore'
import type { ManifestEntry } from '@/lib/player/manifest'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import { RENDITION_PROGRESS_EVENT, type RenditionProgressDetail } from '@/lib/player/rendition-events'
import { setReadingPlace } from '@/lib/reader/reading-place'
import { createRefreshThrottle, fetchManifest } from '@/lib/player/manifest-client'

/** The part of the transport a page reads to show where its book is. */
export type PlayerView = Pick<
  PlayerState,
  'chunkIndex' | 'offsetMs' | 'seekId' | 'isPlaying' | 'speed' | 'voiceId' | 'justFinished'
>

type Viewed = {
  bookId: string
  /** What the page would be at if nothing were playing: the saved place. */
  idle: PlayerView
  /** The word within that passage the reader stopped on, when a view saved one. */
  savedWord: number | null
  entries: ManifestEntry[]
  /** Where each chapter begins, by passage. */
  chapterStarts: ChapterStart[]
  setEntries: (entries: ManifestEntry[]) => void
  voiceId: string
  setVoiceId: (voiceId: string) => void
  /** Make the transport carry this book, from here, playing. */
  takeOver: (chunkIndex: number, offsetMs: number) => void
}

const ViewedContext = createContext<Viewed | null>(null)

/**
 * The book this page is showing, which is not necessarily the book the
 * transport is carrying.
 *
 * The transport lives in the root layout and keeps playing as the reader
 * moves around, so a book page can be open on a book that is NOT the one
 * being heard. Everything on the page that follows the narration - the
 * highlight, the running head, the chapter progress - has to follow it only
 * when it is this book's narration; otherwise it shows the saved place, as
 * it would for a book nobody is playing.
 *
 * Also the page's own copy of "what audio exists" and "which voice", used
 * while the transport is elsewhere. The moment the transport carries this
 * book, the transport's copy takes over, so the two can never disagree.
 */
export function BookSession({
  bookId,
  providerId,
  title,
  author,
  coverId,
  chapterStarts,
  entries: initialEntries,
  voiceId: initialVoiceId,
  position,
  adopt = true,
  children,
}: {
  bookId: string
  providerId: string
  title: string
  author: string | null
  coverId: string | null
  chapterStarts: ChapterStart[]
  entries: ManifestEntry[]
  voiceId: string
  position: { chunkIndex: number; offsetMs: number; charOffset?: number | null }
  /** Take the transport if nothing has it. Off for surfaces that only want the page's view. */
  adopt?: boolean
  children: ReactNode
}) {
  const [entries, setEntries] = useState(initialEntries)
  const [voiceId, setVoiceId] = useState(initialVoiceId)

  const active = usePlayerStore((s) => s.book?.bookId === bookId)
  const playerVoice = usePlayerStore((s) => (s.book?.bookId === bookId ? s.voiceId : ''))
  // Followed while the transport holds this book, so that the voice the page
  // falls back to once another book takes the transport is the last one
  // chosen here, not the one the page loaded with.
  useEffect(() => {
    if (active && playerVoice) setVoiceId(playerVoice)
  }, [active, playerVoice])

  // Audio generated here while the transport is elsewhere: the transport
  // refreshes its own book's entries, so this covers the book it is not
  // carrying. Without it the reader could not seek into anything generated
  // this visit - the same gap the transport's refresh closed for its book.
  const voiceRef = useRef(voiceId)
  voiceRef.current = voiceId
  useEffect(() => {
    if (active) return
    const refresh = createRefreshThrottle(() => {
      const asked = voiceRef.current
      void fetchManifest(bookId, asked)
        .then((next) => {
          if (voiceRef.current === asked) setEntries(next)
        })
        .catch(() => {})
    })
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<RenditionProgressDetail>).detail
      if (detail?.bookId !== bookId) return
      // A delete is one event and must show at once (see RenditionProgressDetail).
      if (detail.removed) refresh.now()
      else refresh.request()
    }
    window.addEventListener(RENDITION_PROGRESS_EVENT, onProgress)
    return () => {
      window.removeEventListener(RENDITION_PROGRESS_EVENT, onProgress)
      refresh.cancel()
    }
  }, [active, bookId])

  const descriptor = useMemo<Omit<LoadedBook, 'autoplay'>>(
    () => ({
      bookId,
      providerId,
      title,
      author,
      coverId,
      chapterStarts,
      initialVoiceId: voiceId,
      initialPosition: position,
    }),
    [bookId, providerId, title, author, coverId, chapterStarts, voiceId, position],
  )

  // A book opened takes the transport, paused at its saved place, unless
  // another book is being heard: browsing is not a request to stop that,
  // and only a click on this book's text takes it then. A paused book is
  // not being heard, and leaving it in the bar made Play play the wrong book.
  useLayoutEffect(() => {
    const { book, isPlaying } = usePlayerStore.getState()
    if (adopt && (!book || (!isPlaying && book.bookId !== bookId))) usePlayerStore.getState().loadBook(descriptor, entries, false)
    // After loadBook, which moves the transport and so forgets any word.
    setReadingPlace(bookId, position.chunkIndex, position.charOffset ?? null)
    // Once, on arrival: later changes to the descriptor are not a request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const takeOver = useCallback(
    (chunkIndex: number, offsetMs: number) => {
      usePlayerStore
        .getState()
        .loadBook({ ...descriptor, initialPosition: { chunkIndex, offsetMs } }, entries, true)
    },
    [descriptor, entries],
  )

  const value = useMemo<Viewed>(
    () => ({
      bookId,
      idle: {
        chunkIndex: position.chunkIndex,
        offsetMs: position.offsetMs,
        seekId: 0,
        isPlaying: false,
        speed: 1,
        voiceId,
        justFinished: false,
      },
      savedWord: position.charOffset ?? null,
      entries,
      chapterStarts,
      setEntries,
      voiceId,
      setVoiceId,
      takeOver,
    }),
    [bookId, position, voiceId, entries, chapterStarts, takeOver],
  )

  return <ViewedContext.Provider value={value}>{children}</ViewedContext.Provider>
}

export function useViewedBook(): Viewed | null {
  return useContext(ViewedContext)
}

/**
 * A slice of the transport, as THIS page's book sees it.
 *
 * The transport's own state when it carries this book (or when there is no
 * page, as in the sample and in tests); the saved place otherwise. A page
 * reading the transport directly would highlight a passage of the wrong
 * book - or, worse, the same chunk number in the right one.
 */
export function usePagePlayer<T>(selector: (s: PlayerView) => T): T {
  const viewed = useContext(ViewedContext)
  return usePlayerStore((s) =>
    !viewed || s.book?.bookId === viewed.bookId ? selector(s) : selector(viewed.idle),
  )
}

/**
 * Whether the transport is carrying this page's book (or there is no page, as
 * in the sample). The one question a surface that reads the audio element's
 * own clock must ask first: that clock belongs to whatever is loaded.
 */
export function usePageCarried(): boolean {
  const viewed = useContext(ViewedContext)
  return usePlayerStore((s) => !viewed || s.book?.bookId === viewed.bookId)
}

/** The voice this page's book is in, and the way to change it. */
export function usePageVoice(): [string, (voiceId: string) => void] {
  const viewed = useContext(ViewedContext)
  const voiceId = usePagePlayer((s) => s.voiceId)
  const setVoice = usePlayerStore((s) => s.setVoice)
  const choose = useCallback(
    (next: string) => {
      // The transport's voice is the transport's: a different book's page
      // choosing a voice must not retune what is being heard.
      if (!viewed || usePlayerStore.getState().book?.bookId === viewed.bookId) setVoice(next)
      else viewed.setVoiceId(next)
    },
    [viewed, setVoice],
  )
  return [voiceId, choose]
}
