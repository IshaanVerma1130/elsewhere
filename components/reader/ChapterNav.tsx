'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { ReaderChapter } from './ReaderPane'
import { useReaderStore } from '@/stores/readerStore'
import { usePagePlayer } from '@/components/player/ViewedBook'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { chapterVoicing, type ChapterVoicing } from '@/lib/reader/chapter-readiness'
import { chapterRemainingMs, type Timeline } from '@/lib/player/timeline'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { CHAPTER_LANDING_PX, glideTo, readingArea, activePager } from '@/lib/reader/glide'
import { useScrollRoot } from '@/lib/reader/scroll-root'

// A fresh `[]` literal every render would re-run useLocalTimeline (and
// everything memoized on it) on every render of a caller with no provider.
const EMPTY_ENTRIES: never[] = []

/**
 * The filled share of the ring for a partly voiced chapter.
 *
 * Kept off both ends: a chapter with one passage of forty would otherwise
 * draw a sliver too thin to see, and one missing a single passage would
 * look exactly like a finished one - and "finished" is the one thing a
 * partial chapter must never be mistaken for.
 */
function partialShare(done: number, total: number): number {
  return Math.min(0.88, Math.max(0.12, done / total))
}

/** A wedge from twelve o'clock, clockwise, over `share` of a radius-4 circle. */
function wedge(share: number): string {
  const a = share * 2 * Math.PI
  const x = (5 + 4 * Math.sin(a)).toFixed(3)
  const y = (5 - 4 * Math.cos(a)).toFixed(3)
  return `M5 5 L5 1 A4 4 0 ${share > 0.5 ? 1 : 0} 1 ${x} ${y} Z`
}

/**
 * A shape and a word, never colour alone: an empty ring, a ring filled as
 * far as the chapter is voiced, a disc. The words carry the same count.
 */
function AudioMark({ voicing: { state, done, total } }: { voicing: ChapterVoicing }) {
  const t = useTranslations('reader')
  const words = t(`chapterNav.voicing.${state}`, { done, total })
  return (
    <span title={words} className="ml-auto inline-flex shrink-0 items-center pl-2 text-ink-faint">
      <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-2.5">
        <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.2" />
        {state === 'ready' ? <circle cx="5" cy="5" r="4" fill="currentColor" /> : null}
        {state === 'partial' ? <path d={wedge(partialShare(done, total))} fill="currentColor" /> : null}
      </svg>
      <span className="sr-only">{words}</span>
    </span>
  )
}

export function ChapterNav({
  chapters,
  starts,
  activeId,
  onNavigate,
  heading = true,
}: {
  chapters: ReaderChapter[]
  /**
   * Where each chapter begins, so this can mark the one being narrated.
   * Absent, nothing is marked - which is what this list did for its whole
   * life until now: it has always HAD an active treatment, and the book
   * page never passed anything to trigger it.
   */
  starts?: ChapterStart[]
  /** An explicit override, for tests and for callers that know better. */
  activeId?: string
  /** Called after a chapter is chosen - the sheet uses this to close itself. */
  onNavigate?: () => void
  /** Off inside a container that is already titled "Contents". */
  heading?: boolean
}) {
  const t = useTranslations('reader')
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const root = useScrollRoot()
  const viewChapterId = useReaderStore((s) => s.viewChapterId)
  const chunkIndex = usePagePlayer((s) => s.chunkIndex)
  const narratedId = starts ? chapterAt(starts, chunkIndex)?.chapterId : undefined
  // The same choice the running head makes - the chapter on screen, the
  // narration's until the page is measured - so the two cannot name
  // different chapters at the same moment.
  const viewed = starts && viewChapterId && starts.some((s) => s.chapterId === viewChapterId) ? viewChapterId : undefined
  const currentId = activeId ?? viewed ?? narratedId

  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const audio = useMemo(() => chapterVoicing(timeline, chapters.map((c) => c.id)), [timeline, chapters])
  const anyAudio = timeline.slots.some((s) => s.generated)

  // One fill for "the row you are in", which GLIDES to the next chapter
  // rather than blinking off one row and on at another. Measured from the
  // active link; until it has been measured (and in tests, which do not lay
  // out) the row's own background carries the mark instead.
  const list = useRef<HTMLUListElement | null>(null)
  const [fill, setFill] = useState<{ top: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const ul = list.current
    if (!ul) return
    const measure = () => {
      const row = ul.querySelector<HTMLElement>('a[aria-current="page"]')
      if (!row || row.offsetHeight === 0) {
        setFill(null)
        return
      }
      setFill({ top: row.offsetTop, height: row.offsetHeight })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(ul)
    return () => observer?.disconnect()
  }, [currentId])

  // Keep the chapter being narrated in view inside the list's own scroll,
  // without moving the page: a long book's current chapter used to sit
  // below the fold of the contents column.
  useLayoutEffect(() => {
    const ul = list.current
    const scroller = ul?.closest<HTMLElement>('[data-contents-scroll]')
    const row = ul?.querySelector<HTMLElement>('a[aria-current="page"]')
    if (!scroller || !row) return
    const top = row.offsetTop - scroller.clientHeight / 3
    if (row.offsetTop < scroller.scrollTop || row.offsetTop + row.offsetHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }
  }, [currentId])

  return (
    <nav data-glide={fill ? '' : undefined}>
      {heading ? <h2 className="mb-3 font-display text-base font-semibold text-ink">{t('chapterNav.contents')}</h2> : null}
      <ul ref={list} className="relative space-y-px">
        {fill ? (
          <li
            aria-hidden
            className="pointer-events-none absolute -inset-x-2 top-0 rounded-control bg-ground-active transition-[transform,height] duration-500 ease-[var(--ease-out)]"
            style={{ transform: `translateY(${fill.top}px)`, height: fill.height }}
          />
        ) : null}
        {chapters.map((chapter) => {
          const active = currentId === chapter.id
          // The book's own structure, shown as structure. A part and the
          // chapters inside it arrive at different depths, so a flat list
          // was stating them as equals - which is exactly what a contents
          // list exists not to do.
          //
          // Indent AND weight, never indent alone: at 13px a single step of
          // padding is easy to miss, and the top level is the level a reader
          // scans for.
          const depth = Math.min(chapter.depth ?? 0, 4)
          const top = depth === 0
          // No circles at all until the book has some audio: a column of
          // empty rings on a book nobody has narrated yet says nothing.
          const voicing = anyAudio ? audio.get(chapter.id) : undefined
          return (
            <li key={chapter.id} style={{ paddingLeft: `${depth * 0.75}rem` }}>
              <a
                href={`#chapter-${chapter.index}`}
                aria-current={active ? 'page' : undefined}
                // Jumping to a chapter is a decision to look somewhere other
                // than the narration. Without releasing follow mode here, the
                // page would scroll straight back to the spoken line and the
                // link would look broken.
                onClick={(event) => {
                  setFollowing(false)
                  onNavigate?.()
                  // Glided there rather than cut to, with the same spring the
                  // narration uses. Pushed as a history entry, as the native
                  // hash jump was, so Back returns to the place in the book
                  // the reader jumped from.
                  const section = document.getElementById(`chapter-${chapter.index}`)
                  if (!section || event.metaKey || event.ctrlKey || event.shiftKey) return
                  event.preventDefault()
                  history.pushState(null, '', `#chapter-${chapter.index}`)
                  // A function, so the landing is re-read as chapters above
                  // take their real height on the way (see glideTo).
                  // In Pages there is no scrolling: the chapter's first spread shows.
                  const pages = activePager()
                  if (pages) return pages.reveal(section, false)
                  glideTo(
                    () => root.top() + section.getBoundingClientRect().top - readingArea(root).top - CHAPTER_LANDING_PX,
                    undefined,
                    root,
                  )
                }}
                // Pulled out to the list's edges so it reads as the row you
                // are in rather than a chip around the words. Additive: the
                // rule still fills and the weight still changes, so the mark
                // never rests on colour alone.
                //
                // ground-active, not ground-sunk. Sunk is DARKER than the
                // ground in both themes, which reads as depth on paper and
                // as nothing at all on ink - the row was invisible in dark
                // mode. This one steps away from the ground in whichever
                // direction that ground has room.
                className={`relative -mx-2 flex gap-2 rounded-control px-2 py-1.5 font-text leading-snug transition-colors duration-300 ease-[var(--ease-out)] ${
                  top ? 'text-[13px]' : 'text-[12.5px]'
                } ${
                  active
                    ? 'bg-ground-active font-semibold text-ink'
                    : top
                      ? 'font-semibold text-ink-soft hover:bg-ground-active/60 hover:text-ink'
                      : 'text-ink-faint hover:bg-ground-active/60 hover:text-ink'
                }`}
              >
                {/* The reader's position, marked rather than merely coloured:
                    a filled rule where they are, a hairline everywhere else. */}
                {/* The rule shortens as the level deepens, so the eye reads
                    the hierarchy from the margin alone. */}
                <span
                  aria-hidden
                  className={`mt-[0.45rem] h-px shrink-0 transition-colors duration-300 ${top ? 'w-3' : 'w-2'} ${
                    active ? 'bg-reading' : top ? 'bg-rule-strong' : 'bg-rule'
                  }`}
                />
                <span className="min-w-0 flex-1">
                  {chapter.title}
                  {/* How far the narration is through its chapter - which
                      need not be the one on screen. aria-hidden: decorative. */}
                  {chapter.id === narratedId && starts ? (
                    <ChapterThrough timeline={timeline} starts={starts} chapterId={chapter.id} />
                  ) : null}
                </span>
                {/* Where the narration is: a dot in the reading blue, on the chapter it stopped in. */}
                {chapter.id === narratedId && starts ? (
                  <span role="img" aria-label={t('chapterNav.narrationHere')} className="mt-[0.4rem] h-1.5 w-1.5 shrink-0 self-start rounded-full bg-reading" />
                ) : null}
                {voicing ? <AudioMark voicing={voicing} /> : null}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * How far through the current chapter the narration is, as a hairline.
 *
 * Its own subscriber to offsetMs, which moves on every timeupdate. Held by
 * the whole list, that subscription re-rendered every row of the contents
 * four times a second to move one line in one of them.
 */
function ChapterThrough({
  timeline,
  starts,
  chapterId,
}: {
  timeline: Timeline
  starts: ChapterStart[]
  chapterId: string
}) {
  const through = usePagePlayer((s) => {
    const start = starts.find((c) => c.chapterId === chapterId)
    if (!start) return null
    const total = chapterRemainingMs(timeline, starts, start.startIndex, 0)
    const left = chapterRemainingMs(timeline, starts, s.chunkIndex, s.offsetMs)
    if (total === null || left === null || total === 0) return null
    // Quantised to a thousandth: a hairline cannot show finer, and an
    // unchanged value is what lets the selector skip a render.
    return Math.round(Math.min(1, Math.max(0, 1 - left / total)) * 1000) / 1000
  })
  if (through === null) return null
  return (
    <span aria-hidden className="m-fade mt-1 block h-px w-full bg-rule">
      <span
        className="block h-px origin-left bg-ink-soft transition-transform duration-500 ease-[var(--ease-out)]"
        style={{ transform: `scaleX(${through})` }}
      />
    </span>
  )
}
