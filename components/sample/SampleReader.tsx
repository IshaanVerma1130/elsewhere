'use client'

import { useMemo } from 'react'
import type { SampleBundle } from '@/lib/sample'
import { ReaderWithHighlight } from '@/components/reader/ReaderWithHighlight'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayerStore } from '@/stores/playerStore'

/**
 * The sample, driven by exactly the components a real book uses.
 *
 * Not a simplified demo: a demo that is not the product teaches the
 * visitor the wrong thing, and the first time they saw the real reader
 * it would be a different, worse surprise. The only difference is where
 * the audio comes from - static files under /sample rather than the
 * route that checks who is asking.
 *
 * `/try` uses it as it comes. The landing hero runs it inside a stage
 * (components/landing/stage/ReaderStage.tsx): the transport docked at the
 * stage's foot rather than the window's, narration starting with the sound
 * off, and the keys left to the page, where Space scrolls.
 */
export function SampleReader({
  sample,
  placement = 'fixed',
  autoplay = false,
  hideRail = false,
}: {
  /** Leaves out the margin rail that repeats the narrated line; /try does. */
  hideRail?: boolean
  sample: SampleBundle
  /** Where the transport sits: see PlayerBar's `placement`. */
  placement?: 'fixed' | 'inline'
  /** `'muted'` starts the narration silenced, when it turns on. See PlayerBar. */
  autoplay?: 'muted' | false
}) {
  const blocks = useMemo(() => new Map(Object.entries(sample.blocks)), [sample.blocks])
  // Where each tale begins, so the transport can say "time left in this
  // chapter", stop the sleep timer at a chapter's end, and name the chapter
  // to the lock screen and the car.
  const chapterStarts = useMemo(
    () =>
      sample.chapters.flatMap((c) => {
        const first = sample.chunks.find((k) => k.chapterId === c.id)
        return first ? [{ startIndex: first.index, chapterId: c.id, title: c.title }] : []
      }),
    [sample.chapters, sample.chunks],
  )

  // Silenced narration is not something to put on the lock screen. Never
  // muted on /try, so nothing changes there.
  const muted = usePlayerStore((s) => s.muted)

  return (
    <>
      <ReaderWithHighlight
        chapters={sample.chapters}
        chunks={sample.chunks}
        entries={sample.entries}
        blocksByChapter={blocks}
        hideRail={hideRail}
      />
      {/* bookId is the sample's own, and no position is ever saved for it:
          there is no account to save one against. */}
      <PlayerBar
        entries={sample.entries}
        providerId="sample"
        initialVoiceId="sample"
        bookId="sample"
        chapterStarts={chapterStarts}
        initialPosition={{ chunkIndex: sample.chunks[0]?.index ?? 0, offsetMs: 0 }}
        ephemeral
        media={muted ? undefined : { title: sample.title, author: sample.author, artworkUrl: null }}
        placement={placement}
        autoplay={autoplay}
        keys={placement !== 'inline'}
      />
    </>
  )
}
