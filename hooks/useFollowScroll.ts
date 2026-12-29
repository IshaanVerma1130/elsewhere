'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'
import { htmlNarrated, NARRATED_MOVED } from '@/lib/reader/html-chapters'
import {
  activePager,
  cancelGlide,
  glideTo,
  PAGER_SET,
  PLACE_LINE,
  readingArea,
  readingLineTarget,
} from '@/lib/reader/glide'
import { WINDOW_ROOT, useScrollRoot, type ScrollRoot } from '@/lib/reader/scroll-root'

export { springStep } from '@/lib/reader/glide'

/**
 * The keys that move a page. Typing must not count as scrolling away.
 *
 * Not Space: the transport claims it for play/pause, so it never scrolls
 * here - and counting it made every pause drop follow mode and raise
 * "Back to the narration" over a page that had not moved.
 */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

/**
 * The comfortable zone, as shares of the reading area. While the narrated
 * line is inside it the page does NOT move.
 *
 * The old follow re-centred on every sentence - a move every few seconds,
 * for hours, each one starting from rest - so the text was never still
 * long enough to read. Now the page holds, the lit line walks down it the
 * way your eye would, and only when it nears the bottom does the page
 * glide it back up to the reading line: something like turning a page, a
 * dozen lines at a time. It is also why clicking a passage you can see no
 * longer slides that passage out from under the pointer.
 */
export const ZONE_TOP = 0.12
export const ZONE_BOTTOM = 0.66

/**
 * The element the narration is currently on.
 *
 * Found by attribute rather than threaded through as a ref: ReaderPane
 * already documents `data-active` as the stable hook for "this is the passage
 * being narrated", and the highlight tests hold onto it too. The sentence is
 * the precise target; the paragraph is the fallback for a chunk ingested with
 * no sentence offsets, which renders as one unmarked span and so has no
 * sentence to aim at.
 */
export function narratedElement(): HTMLElement | Range | null {
  return (
    // In a chapter shown in the book's own markup the sentence is a painted
    // Range, not an element; it measures the same way.
    htmlNarrated() ??
    document.querySelector<HTMLElement>('[data-testid="sentence"][data-active="true"]') ??
    document.querySelector<HTMLElement>('[data-chunk-index][data-active="true"]')
  )
}

/**
 * Whether the narrated line is already inside the comfortable zone - the
 * one test `follow` uses to decide the page need not move, and the one the
 * "back to where you left off" button uses to decide there is nowhere to go.
 * Said once so the two cannot disagree about what "already there" means.
 */
export function narrationAtReadingLine(root: ScrollRoot = WINDOW_ROOT): boolean {
  const el = narratedElement()
  if (!el) return false
  // In Pages, "at the reading line" is "on the spread showing".
  const pages = activePager()
  if (pages) return pages.shows(el)
  const area = readingArea(root)
  const at = (el.getBoundingClientRect().top - area.top) / area.height
  return at >= ZONE_TOP && at <= ZONE_BOTTOM
}

/**
 * Whether a wheel or touch at `target` scrolls something of its own - a
 * dropdown list, a sheet, the contents column - rather than the page.
 *
 * Every wheel used to count as "the reader scrolled away", so scrolling
 * through the voice list dropped follow mode and raised "Back to the
 * narration" over a page that had not moved an inch.
 *
 * Inside a stage the stage itself is the page, so the walk stops there:
 * otherwise a wheel over the stage's text counts as an inner box and never
 * drops follow mode.
 */
export function scrollsItsOwnBox(target: EventTarget | null, page: Element | null = null): boolean {
  let el = target instanceof Element ? target : null
  while (el && el !== page && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLDialogElement) return true
    const style = getComputedStyle(el)
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return true
    el = el.parentElement
  }
  return false
}

/**
 * `playing` says whether narration is running. Follow mode only moves the
 * page to a line that is being read: with nothing playing, the last line
 * spoken is still in the store, and following it used to glide the page
 * on every click with no voice at all. Arrival is the exception: the page
 * still opens, instantly, at the saved place.
 */
export function useFollowScroll(
  key: string,
  playing = true,
  /** Where the reader stopped, finer than the narrated line: wins the opening placement. */
  place?: () => Element | Range | null,
): {
  following: boolean
  resume: () => void
} {
  const following = useReaderStore((s) => s.following)
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const lastKey = useRef<string | null>(null)
  const root = useScrollRoot()

  /**
   * Bring the narration to the reading line.
   *
   * `force` is for resume: the reader asked to go back, so it goes even if
   * the line happens to be on screen. A plain follow moves the page only
   * once the line has left the comfortable zone. `instant` is for the first
   * placement on arrival: the page should open where the reader was, not
   * open somewhere else and then slide.
   */
  const follow = useCallback((force: boolean, instant: boolean) => {
    // The first placement is not following a voice, it is opening the book
    // at the reader's place, and a book opens paused. Gating it on playing
    // opened every book at its first page.
    if (!playing && !instant) return
    const word = instant ? place?.() : null
    const el = word ?? narratedElement()
    if (!el) return
    // The narrated line being on screen settles it, unless the reader's
    // word is what is being placed: the passage can show while the word
    // is on the next page.
    if (!force && !word && narrationAtReadingLine(root)) return
    // In Pages the narration turns the page instead of moving it.
    const pages = activePager()
    if (pages) return pages.reveal(el, instant)
    const target = readingLineTarget(el, word ? PLACE_LINE : undefined, root)
    if (instant) {
      cancelGlide()
      if (Math.abs(target - root.top()) >= 1) root.scrollTo(target)
      return
    }
    glideTo(target, undefined, root)
  }, [root, playing, place])

  useEffect(() => {
    const stop = () => {
      cancelGlide()
      setFollowing(false)
    }
    // In a stage, only a gesture over the stage is the reader taking the
    // page: a wheel anywhere else on the landing scrolls the landing, and
    // used to drop follow mode before the demo had played a word.
    const outsideStage = (event: Event) =>
      root.el !== null && !(event.target instanceof Node && root.el.contains(event.target))
    const stopUnlessInner = (event: Event) => {
      if (outsideStage(event)) return
      if (scrollsItsOwnBox(event.target, root.el)) return
      stop()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(event.key)) return
      if (outsideStage(event)) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.closest('input, textarea, select') || target.isContentEditable)
      ) {
        return
      }
      stop()
    }
    // A wheel or a touchmove only ever comes from a person; our own
    // scrolling fires `scroll`, which could not tell the two apart.
    window.addEventListener('wheel', stopUnlessInner, { passive: true })
    window.addEventListener('touchmove', stopUnlessInner, { passive: true })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('wheel', stopUnlessInner)
      window.removeEventListener('touchmove', stopUnlessInner)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [setFollowing, root])

  useEffect(() => {
    if (!following) return
    if (lastKey.current === key) return
    const first = lastKey.current === null
    // A chapter in the book's own markup paints its sentence after this
    // effect has run. The first placement waits for that paint: taken
    // here, it found nothing, counted the line as placed, and the book
    // opened at its first page instead of the reader's place, in Scroll
    // and in Pages alike.
    // A book that opens in Pages starts in Scroll for a commit. Placed
    // there, the reader's word is scrolled to and Pages then re-derives its
    // spread from the top of that scroll - a paragraph or more away from
    // the word. It waits for Pages, which can turn to the word itself.
    //
    // Both waits are one: the first placement needs the pager (in Pages)
    // AND something to place. They used to be tried in turn, so a book that
    // reached Pages before its narrated sentence was painted - the case
    // when the audio was playing as the reader came back, and there is no
    // saved word to place instead - spent its one placement on nothing and
    // stayed on its first page.
    const awaitingPages = () => useReaderView.getState().view === 'pages' && !activePager()
    const placeable = () => !awaitingPages() && Boolean(place?.() || narratedElement())
    if (first && !placeable()) {
      const onReady = () => {
        if (lastKey.current !== null || !placeable()) return
        lastKey.current = key
        follow(false, true)
      }
      window.addEventListener(PAGER_SET, onReady)
      window.addEventListener(NARRATED_MOVED, onReady)
      return () => {
        window.removeEventListener(PAGER_SET, onReady)
        window.removeEventListener(NARRATED_MOVED, onReady)
      }
    }
    lastKey.current = key
    follow(false, first)
  }, [key, following, follow])

  useEffect(() => cancelGlide, [])

  const resume = useCallback(() => {
    if (!playing) return
    // Recorded as already followed, so the effect above does not see a
    // "new" line when following turns back on and start a second glide on
    // top of this one.
    lastKey.current = key
    setFollowing(true)
    follow(true, false)
  }, [setFollowing, follow, key, playing])

  return { following, resume }
}
