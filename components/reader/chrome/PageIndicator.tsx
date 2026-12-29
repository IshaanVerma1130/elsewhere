'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { hasPrintedPages, pageIndicator, placeOfLabel, placeOfPage, type OutlineChapter } from '@/lib/reader/page-count'
import { readingArea } from '@/lib/reader/glide'
import { goToPlace } from '@/lib/reader/places'
import { samePageLabel } from '@/lib/book/page-labels'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'

type Here = { chapterId: string; page: number; pages: number }

/**
 * The page indicator at the foot of the column: "47 of 340", in both views.
 *
 * Hovering it (or tapping it) raises the scrubber: a slider over the whole
 * book whose label names the chapter and the nearest heading under the
 * thumb; letting go goes there - by turning to it in Pages, by gliding in
 * Scroll, through the same seam every other jump uses.
 */
export function PageIndicator({
  outline,
  folded = [],
  plain,
  full,
}: {
  outline: OutlineChapter[]
  /** Printed pages that are in the opening pages: asked for, they open that sheet. */
  folded?: string[]
  /** Only the number, no button: the phone's, which has no room for one. */
  plain?: boolean
  /** In `plain`, "271 of 847" rather than "271". */
  full?: boolean
}) {
  const t = useTranslations('reader')
  const [here, setHere] = useState<Here | null>(null)
  const perPage = useRef<{ sig: string; value: number; estimated: boolean } | null>(null)
  const [open, setOpen] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)
  // "Go to printed page": what is typed, and what it was told when it found nothing.
  const [typed, setTyped] = useState('')
  const [missing, setMissing] = useState<string | null>(null)
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const pop = useRef<HTMLDivElement | null>(null)
  // Sideways, to keep the scrubber on the screen when the number is at an edge.
  const [nudge, setNudge] = useState(0)

  const measure = useCallback(() => {
    const view = useReaderView.getState()
    let next: Here | null = null
    let sig = ''
    let area = { width: 0, height: 0, sec: null as HTMLElement | null }
    // Pages a chapter must fill before its density is trusted: its last
    // page (its last spread, in Pages) is only partly full.
    let full = 3
    if (view.pages && view.position) {
      const article = document.querySelector<HTMLElement>('[data-pages]')
      const sec = article?.querySelector<HTMLElement>(`section[data-chapter-id="${CSS.escape(view.position.chapterId)}"]`)
      if (article && sec) {
        const gap = parseFloat(getComputedStyle(sec).columnGap) || 0
        // A phone, or one page on a tablet, has a column a spread; a spread has two.
        const cols = getComputedStyle(sec).columnCount === '1' ? 1 : 2
        const column = (article.clientWidth - gap * (cols - 1)) / cols + gap
        const pages = Math.max(1, Math.round((sec.scrollWidth + gap) / column))
        next = { chapterId: view.position.chapterId, page: view.position.spread * cols + 1, pages }
        area = { width: column - gap, height: article.clientHeight, sec }
        full = 4
        sig = `pages|${cols}|${article.clientWidth}|${getComputedStyle(sec).fontSize}|${article.clientHeight}`
      }
    } else {
      const id = useReaderStore.getState().viewChapterId ?? outline[0]?.id
      const sec = id ? document.querySelector<HTMLElement>(`section[data-chapter-id="${CSS.escape(id)}"]`) : null
      if (id && sec) {
        const reading = readingArea()
        const rect = sec.getBoundingClientRect()
        const pages = Math.max(1, Math.ceil(rect.height / reading.height))
        next = { chapterId: id, page: Math.floor((reading.top - rect.top) / reading.height) + 1, pages }
        sig = `scroll|${Math.round(rect.width)}|${getComputedStyle(sec).fontSize}|${Math.round(reading.height)}`
        area = { width: rect.width, height: reading.height, sec }
      }
    }
    if (!next) return
    // The page size is read once per layout, from the chapter laid out
    // then, so the totals stay put while the reader moves through chapters
    // of different density.
    // A chapter that fits on a page or a spread - a part title, an epigraph -
    // says nothing about how much a full page holds: dividing its three
    // characters by one spread once counted 1984 as 395,454 pages. Until a
    // longer chapter is laid out, the page size is estimated from the type
    // and the area.
    const chars = outline.find((c) => c.id === next.chapterId)?.chars ?? 0
    const stale = !perPage.current || perPage.current.sig !== sig || perPage.current.estimated
    if (stale && chars > 0 && next.pages >= full) perPage.current = { sig, value: chars / next.pages, estimated: false }
    else if (!perPage.current || perPage.current.sig !== sig) {
      perPage.current = { sig, value: estimatePerPage(area.sec, area.width, area.height), estimated: true }
    }
    setHere((prev) =>
      prev && prev.chapterId === next.chapterId && prev.page === next.page && prev.pages === next.pages ? prev : next,
    )
  }, [outline])

  useEffect(() => {
    let frame: number | null = null
    const schedule = () => {
      if (frame === null)
        frame = requestAnimationFrame(() => {
          frame = null
          measure()
        })
    }
    schedule()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const a = useReaderView.subscribe(schedule)
    const b = useReaderStore.subscribe((s, p) => {
      if (s.viewChapterId !== p.viewChapterId) schedule()
    })
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      a()
      b()
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [measure])

  const value = useCallback(() => {
    if (!here || !perPage.current) return null
    return pageIndicator(outline, here, perPage.current.value)
  }, [here, outline])
  const shown = value()

  const keepOpen = () => {
    if (closing.current) clearTimeout(closing.current)
    setOpen(true)
  }
  const leave = () => {
    if (closing.current) clearTimeout(closing.current)
    closing.current = setTimeout(() => {
      // Typing a page keeps it open, wherever the pointer has wandered.
      if (drag === null && !pop.current?.contains(document.activeElement)) setOpen(false)
    }, 280)
  }

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  // Measured with no nudge in force, so the shift is the one this place needs.
  useLayoutEffect(() => {
    const el = pop.current
    if (!open || !el) return setNudge(0)
    const r = el.getBoundingClientRect()
    const edge = 8
    const left = r.left - nudge
    const right = r.right - nudge
    const vw = document.documentElement.clientWidth
    setNudge(left < edge ? edge - left : right > vw - edge ? vw - edge - right : 0)
    // The scrubber's own size and place decide it; `nudge` is what it sets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, here])

  if (!shown) return null
  const thumb = drag ?? shown.page
  const place = perPage.current ? placeOfPage(outline, thumb, perPage.current.value) : null
  const goToPrinted = () => {
    const to = placeOfLabel(outline, typed)
    const inOpening = !to && folded.some((label) => samePageLabel(label, typed))
    if (!to && !inOpening) return setMissing(typed.trim())
    setMissing(null)
    setTyped('')
    setOpen(false)
    if (to) goToPlace(to.chapter.index, to.at)
    else useReaderChrome.getState().open('opening')
  }
  const go = (page: number) => {
    const to = perPage.current ? placeOfPage(outline, page, perPage.current.value) : null
    setDrag(null)
    if (to) goToPlace(to.chapter.index, to.at)
  }

  return (
    // A mouse raises it by hovering; a finger by tapping, which also "enters" - so not by that.
    <div
      ref={box}
      className="relative"
      onPointerEnter={(e) => e.pointerType === 'mouse' && keepOpen()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && leave()}
    >
      {open ? (
        <div
          ref={pop}
          style={{ marginLeft: nudge }}
          data-dismissable
          className="m-pop absolute bottom-[calc(100%+0.75rem)] left-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-float border border-rule bg-ground px-4 pb-3.5 pt-3 shadow-float"
        >
          <p className="truncate font-[family-name:var(--font-literata)] text-[15px] text-ink" aria-live="polite">
            {place ? place.chapter.title : ''}
          </p>
          <p className="mt-0.5 h-5 truncate font-[family-name:var(--font-literata)] text-[13px] italic text-ink-soft">
            {place?.heading && place.heading !== place.chapter.title ? place.heading : ''}
          </p>
          <div className="relative mt-2.5">
            <input
              type="range"
              min={1}
              max={shown.total}
              step={1}
              value={thumb}
              aria-label={t('pageIndicator.goTo')}
              aria-valuetext={
                place
                  ? t('pageIndicator.valueTextIn', { page: thumb, total: shown.total, chapter: place.chapter.title })
                  : t('pageIndicator.label', { page: thumb, total: shown.total })
              }
              onChange={(e) => setDrag(Number(e.target.value))}
              onPointerUp={(e) => go(Number((e.target as HTMLInputElement).value))}
              onKeyUp={(e) => {
                if (e.key === 'Enter') go(thumb)
              }}
              className="page-scrubber w-full"
            />
          </div>
          {hasPrintedPages(outline) || folded.length > 0 ? (
            <form
              className="mt-3 flex items-center gap-2 border-t border-rule pt-3"
              onSubmit={(e) => {
                e.preventDefault()
                goToPrinted()
              }}
            >
              <label htmlFor="printed-page" className="shrink-0 font-text text-[13px] text-ink-soft">
                {t('pageIndicator.printed')}
              </label>
              <input
                id="printed-page"
                type="text"
                inputMode="text"
                autoComplete="off"
                value={typed}
                placeholder={t('pageIndicator.printedPlaceholder')}
                onChange={(e) => {
                  setTyped(e.target.value)
                  setMissing(null)
                }}
                aria-invalid={missing !== null}
                className="min-w-0 flex-1 rounded-control border border-rule bg-ground-sunk px-2.5 py-1 font-band text-[13px] text-ink tnum focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
              />
            </form>
          ) : null}
          {missing !== null ? (
            <p className="mt-1.5 font-text text-[12px] text-ink-faint" role="status">
              {t('pageIndicator.noSuchPage', { label: missing })}
            </p>
          ) : null}
          <p className="mt-2 flex justify-between font-text text-[12px] text-ink-faint">
            <span className="font-band tnum">
              {t('pageIndicator.ofTotal', { page: thumb, total: shown.total })}
            </span>
            {drag !== null && drag !== shown.page ? <span>{t('pageIndicator.release')}</span> : null}
          </p>
        </div>
      ) : null}
      <button
        type="button"
        aria-label={t('pageIndicator.label', { page: shown.page, total: shown.total })}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        // Only a keyboard's focus raises it: a tap focuses too, and would open it just before it closed it.
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && keepOpen()}
        // Frosted: it floats over moving text in Scroll.
        className={
          plain
            ? 'press pointer-events-auto inline-flex h-9 items-center px-3 font-band text-[13px] text-ink-faint tnum focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
            : 'press inline-flex h-9 items-center rounded-control border border-rule bg-ground px-3.5 font-band text-[13px] text-ink-soft tnum transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
        }
      >
        {plain && !(full || open) ? shown.page : t('pageIndicator.ofTotal', { page: shown.page, total: shown.total })}
      </button>
    </div>
  )
}

/** Characters a full page of this type holds, from the font and the area. */
function estimatePerPage(sec: HTMLElement | null, width: number, height: number): number {
  if (!sec || width <= 0 || height <= 0) return 1500
  const style = getComputedStyle(sec)
  const size = parseFloat(style.fontSize) || 16
  const line = parseFloat(style.lineHeight) || size * 1.5
  return Math.max(1, Math.round((width / (size * 0.5)) * (height / line)))
}
