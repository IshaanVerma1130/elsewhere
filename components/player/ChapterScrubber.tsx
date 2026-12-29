'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import type { Timeline } from '@/lib/player/timeline'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'

/** `m:ss`, or `h:mm:ss` past an hour. */
export function formatMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`
}

/**
 * The scrubber, over the chapter being heard rather than the whole book.
 *
 * A ten-hour bar cannot be scrubbed to a sentence, and the per-passage
 * marks it was drawn with (one per passage, a thousand of them) said more
 * about how the book is stored than where the listener is. A chapter is a
 * span a thumb can move through. Three shades: heard, made but not heard,
 * not made yet - and a seek never goes past what is made, because there is
 * nothing there to play.
 */
export function ChapterScrubber({
  timeline,
  starts,
  globalMs,
  onSeek,
}: {
  timeline: Timeline
  starts: ChapterStart[]
  globalMs: number
  onSeek: (ms: number) => void
}) {
  const t = useTranslations('player')
  const span = useMemo(() => {
    const at = timeline.slots.find((s) => globalMs >= s.startMs && globalMs < s.startMs + s.durationMs) ??
      timeline.slots[timeline.slots.length - 1]
    if (!at) return null
    const chapter = chapterAt(starts, at.chunkIndex)
    const next = chapter ? starts.find((s) => s.startIndex > chapter.startIndex) : undefined
    const slots = timeline.slots.filter(
      (s) => (!chapter || s.chunkIndex >= chapter.startIndex) && (!next || s.chunkIndex < next.startIndex),
    )
    if (slots.length === 0) return null
    const from = slots[0].startMs
    const last = slots[slots.length - 1]
    const to = last.startMs + last.durationMs
    let madeTo = from
    for (const s of slots) if (s.generated) madeTo = s.startMs + s.durationMs
    const failed = slots.filter((s) => s.failed).map((s) => ({ left: s.startMs - from, width: s.durationMs }))
    return { from, to, madeTo, failed }
  }, [timeline, starts, globalMs])

  if (!span) return null
  const length = Math.max(1, span.to - span.from)
  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / length) * 100))}%`
  const at = Math.min(Math.max(0, globalMs - span.from), length)
  const made = span.madeTo - span.from

  return (
    <div>
      <div className="relative h-6">
        <div aria-hidden className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-ink/15">
          <div className="absolute inset-y-0 left-0 bg-ink/35" style={{ width: pct(made) }} />
          <div className="absolute inset-y-0 left-0 bg-ink" style={{ width: pct(at) }} />
          {span.failed.map((f, i) => (
            <div key={i} className="absolute inset-y-0 bg-failed" style={{ left: pct(f.left), width: pct(f.width) }} />
          ))}
        </div>
        <input
          type="range"
          aria-label={t('scrubber.seek')}
          min={0}
          max={length}
          step={1000}
          value={at}
          aria-valuetext={t('scrubber.valueText', { at: formatMs(at), length: formatMs(length) })}
          onChange={(e) => onSeek(span.from + Math.min(Number(e.target.value), made))}
          className="chapter-range absolute inset-0 h-full w-full cursor-pointer"
        />
      </div>
      <div className="mt-0.5 flex justify-between font-band text-[11px] text-ink-faint tnum">
        <span>{formatMs(at)}</span>
        <span>−{formatMs(length - at)}</span>
      </div>
    </div>
  )
}
