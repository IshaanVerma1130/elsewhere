'use client'

import { useEffect, useRef } from 'react'
import { metadataInit, positionState, type MediaInfo } from '@/lib/player/media-session'

export type MediaSessionInput = {
  media: MediaInfo | null
  chapterTitle: string | null
  isPlaying: boolean
  globalMs: number
  totalMs: number
  speed: number
  /** Bumped on every deliberate seek; position state is re-sent on it. */
  seekId: number
  /** The narration element; position state is re-sent each time it loads a passage. */
  element?: { current: HTMLMediaElement | null }
  actions: {
    play: () => void
    pause: () => void
    seekTo: (ms: number) => void
    previousLine: () => void
    nextLine: () => void
  }
}

function session(): MediaSession | null {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null
}

/**
 * Tells the OS what is playing and lets it drive the transport: lock
 * screens, headset buttons, car screens. A browser without the API simply
 * gets nothing.
 */
export function useMediaSession(input: MediaSessionInput): void {
  const { media, chapterTitle, isPlaying, totalMs, speed, seekId, element } = input
  // Handlers are registered once and read the latest values through this,
  // so a re-render never re-registers them mid-press.
  const latest = useRef(input)
  latest.current = input

  const title = media?.title
  const author = media?.author ?? null
  const artworkUrl = media?.artworkUrl ?? null
  useEffect(() => {
    const s = session()
    if (!s || !title) return
    s.metadata = new MediaMetadata(metadataInit({ title, author, artworkUrl }, chapterTitle))
  }, [title, author, artworkUrl, chapterTitle])

  useEffect(() => {
    const s = session()
    if (s) s.playbackState = isPlaying ? 'playing' : 'paused'
  }, [isPlaying])

  // Re-sent on play/pause, speed and deliberate seeks: between those the OS
  // extrapolates from playbackRate, so a call per timeupdate is waste.
  useEffect(() => {
    sendPosition(latest.current)
  }, [isPlaying, speed, seekId, totalMs])

  // iOS rebuilds Now Playing from the element whenever it loads a new src,
  // so each passage would show as its own short track starting at 0:00 -
  // which is what a skip across passages looked like on the lock screen.
  // Saying the book's position again once the element has the new passage
  // puts it back.
  useEffect(() => {
    const el = element?.current
    if (!el) return
    const resend = () => sendPosition(latest.current)
    el.addEventListener('loadedmetadata', resend)
    el.addEventListener('playing', resend)
    return () => {
      el.removeEventListener('loadedmetadata', resend)
      el.removeEventListener('playing', resend)
    }
  }, [element])

  useEffect(() => {
    const s = session()
    if (!s) return
    const a = () => latest.current.actions
    // Prev/next move a line. iOS shows ±10s buttons instead of track buttons
    // whenever seek handlers exist, so those are cleared, not set: time
    // nudges mean nothing in narration, where a line is the unit a listener
    // wants back.
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => a().play()],
      ['pause', () => a().pause()],
      ['seekbackward', null],
      ['seekforward', null],
      [
        'seekto',
        (d) => {
          if (d.seekTime != null) a().seekTo(d.seekTime * 1000)
        },
      ],
      ['previoustrack', () => a().previousLine()],
      ['nexttrack', () => a().nextLine()],
    ]
    for (const [action, handler] of handlers) {
      try {
        s.setActionHandler(action, handler)
      } catch {
        // This browser does not support that action; the rest still work.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          s.setActionHandler(action, null)
        } catch {
          // Unsupported, so never set.
        }
      }
    }
  }, [])
}

function sendPosition({ globalMs, totalMs, speed }: MediaSessionInput): void {
  const s = session()
  if (!s || totalMs <= 0) return
  try {
    s.setPositionState(positionState(globalMs, totalMs, speed))
  } catch {
    // Some browsers reject a state they consider inconsistent; the
    // metadata and controls still work without a position.
  }
}
