'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { wordAtLine, wordAtSpread } from '@/lib/reader/page-anchor'
import { cancelGlide, PLACE_LINE, prefersReducedMotion, readingArea, readingLineTarget, setPager } from '@/lib/reader/glide'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'
import { useScrollRoot } from '@/lib/reader/scroll-root'
import { pageTurn, type PageTurn } from '@/lib/reader/page-turn'
import type { Pt } from '@/lib/reader/page-fold'

const SECTION = 'section[data-chapter-id]'

/** One page is a touch screen's choice; a screen without touch has the spread. */
const pagesLayout = () =>
  !window.matchMedia('(pointer: coarse)').matches
    ? 'double'
    : // A phone upright has room for one page whatever was chosen on its side.
      window.matchMedia('(max-width: 767px)').matches
      ? 'single'
      : useReaderView.getState().layout

/** How near the pointer has to come for a page-turn button to show. */
const NEAR_PX = 180

/**
 * Pages: one chapter at a time, set in two columns, a spread turned at a
 * time. No crease - the gutter is space, not a fold.
 *
 * The chapter is laid out by CSS columns inside a fixed-height box, so its
 * text flows sideways into as many columns as it needs; a spread is two of
 * them, and turning slides the chapter by one spread width (transform only,
 * a crossfade under reduced motion). Past the last spread the next chapter
 * is laid out. The wheel turns nothing; the frosted buttons at the spread's
 * outer edges, ←/→ and PageUp/PageDown, and a swipe do.
 *
 * Everything that used to scroll the page to a place - the narration, the
 * contents list, a link, the notes index - reaches this through the pager
 * seam in lib/reader/glide.ts and turns to the spread instead.
 */
export function Pages({ article }: { article: { current: HTMLElement | null } }) {
  const t = useTranslations('reader')
  const current = useRef<HTMLElement | null>(null)
  const spread = useRef(0)
  const count = useRef(1)
  const [edges, setEdges] = useState({ first: true, last: false })
  const [near, setNear] = useState({ left: false, right: false })
  const [coarse, setCoarse] = useState(false)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const setPosition = useReaderView((s) => s.setPosition)
  // The curl turn in flight on a touch screen, if any; settled before the next begins.
  const turning = useRef<PageTurn | null>(null)
  // The words the reader is on, so a reflow keeps them rather than the spread number.
  const holds = useRef<Range | null>(null)
  // What Scroll scrolls - the window, or a stage - to come back to.
  const root = useScrollRoot()

  const geometry = useCallback(() => {
    const el = article.current
    const sec = current.current
    if (!el || !sec) return null
    const width = el.clientWidth
    const gap = parseFloat(getComputedStyle(sec).columnGap) || 0
    return { width, gap, stride: width + gap }
  }, [article])

  const sections = useCallback(
    () => Array.from(article.current?.querySelectorAll<HTMLElement>(SECTION) ?? []),
    [article],
  )

  /** Lays out the spread `to` of the current chapter, and says where the reader is. */
  const apply = useCallback(
    (to: number, how: 'slide' | 'enter-next' | 'enter-previous' | 'jump' | 'instant', keepWords = false) => {
      const el = article.current
      const g = geometry()
      const sec = current.current
      if (!el || !g || !sec) return
      count.current = Math.max(1, Math.round((sec.scrollWidth + g.gap) / g.stride))
      const next = Math.max(0, Math.min(count.current - 1, to))
      spread.current = next
      if (!keepWords) holds.current = wordAtSpread(sec, next, g.stride)
      const place = (x: number) => el.style.setProperty('--pages-x', `${x}px`)
      const target = -next * g.stride
      const reduced = prefersReducedMotion()
      el.getAnimations().forEach((a) => a.cancel())
      if (how === 'instant') {
        el.setAttribute('data-turn', 'none')
        place(target)
      } else if (reduced || how === 'jump') {
        // A jump of more than a spread settles in place with a short, soft
        // fade - never to a blank page - rather than sliding through every
        // page between; under reduced motion every turn does this.
        el.setAttribute('data-turn', 'none')
        place(target)
        el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
      } else if (how === 'slide') {
        el.setAttribute('data-turn', 'slide')
        place(target)
      } else {
        // Into the next chapter (or back into the previous one) the new
        // spread slides in from the side the reader is heading, exactly as
        // a turn within a chapter does: it starts one spread away, off the
        // page, and nothing ever fades to blank.
        el.setAttribute('data-turn', 'none')
        place(how === 'enter-next' ? target + g.stride : target - g.stride)
        void sec.offsetWidth
        el.setAttribute('data-turn', 'slide')
        place(target)
      }
      const all = sections()
      const i = all.indexOf(sec)
      setEdges({ first: i <= 0 && next === 0, last: i === all.length - 1 && next === count.current - 1 })
      setPosition({ chapterId: sec.getAttribute('data-chapter-id') ?? '', spread: next, spreads: count.current })
    },
    [article, geometry, sections, setPosition],
  )

  /** Shows a chapter (laying it out in columns) without choosing a spread. */
  const show = useCallback((sec: HTMLElement) => {
    if (current.current === sec) return false
    current.current?.removeAttribute('data-current')
    sec.setAttribute('data-current', '')
    current.current = sec
    return true
  }, [])

  /** The spread holding a target, in the chapter showing. */
  const spreadOf = useCallback(
    (target: Element | Range): number => {
      const g = geometry()
      const sec = current.current
      if (!g || !sec || target === sec) return 0
      const rects = target.getClientRects()
      const rect = rects.length > 0 ? rects[0] : target.getBoundingClientRect()
      const x = rect.left + 1 - sec.getBoundingClientRect().left
      return Math.floor(x / g.stride)
    },
    [geometry],
  )

  /** The spread again after the text reflowed: the words held, wherever they are now. */
  const relayout = useCallback(() => {
    const held = holds.current
    apply(held?.startContainer.isConnected ? spreadOf(held) : spread.current, 'instant', true)
  }, [apply, spreadOf])

  const reveal = useCallback(
    (target: Element | Range, instant: boolean) => {
      turning.current?.settle()
      const node = target instanceof Range ? target.startContainer : target
      const el = node instanceof Element ? node : node.parentElement
      const sec = (el?.matches(SECTION) ? el : el?.closest<HTMLElement>(SECTION)) as HTMLElement | null
      if (!sec || !article.current?.contains(sec)) return
      const moved = show(sec)
      const to = spreadOf(target)
      apply(to, instant ? 'instant' : moved || Math.abs(to - spread.current) > 1 ? 'jump' : 'slide')
      // The target itself is what the reader is on, not the top of its spread.
      const at = target instanceof Range ? target.cloneRange() : document.createRange()
      if (target instanceof Element) at.selectNodeContents(target)
      holds.current = at
    },
    [article, show, spreadOf, apply],
  )

  const shows = useCallback(
    (target: Element | Range) => {
      const node = target instanceof Range ? target.startContainer : target
      const el = node instanceof Element ? node : node.parentElement
      if (!el || !current.current?.contains(el)) return false
      return spreadOf(target) === spread.current
    },
    [spreadOf],
  )

  /**
   * A page turned by curl: null where there is no page to turn that way (the
   * edge of the book).
   * `grab` is where a finger took hold; without one the corner is lifted.
   */
  const curlFor = useCallback(
    (dir: 1 | -1, grab?: Pt) => {
      const g = geometry()
      const sec = current.current
      const el = article.current
      if (!g || !sec || !el) return null
      const all = sections()
      const at = spread.current
      const next = at + dir
      const inChapter = next >= 0 && next < count.current
      const nextSec = all[all.indexOf(sec) + dir]
      if (!inChapter && !nextSec) return null
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const box = el.getBoundingClientRect()
      const mid = box.left + box.width / 2
      const double = getComputedStyle(sec).columnCount === '2'
      const whole = { left: 0, top: 0, right: vw, bottom: vh }
      const x = -at * g.stride
      const layout = el.getAttribute('data-pages-layout')
      const y = Math.min(vh - 1, Math.max(1, grab?.y ?? vh * 0.75))
      // The page being taken, or the half of a spread that is.
      const rect = !double ? whole : dir === 1 ? { ...whole, left: mid } : { ...whole, right: mid }
      const stays = double ? { section: sec, x, rect: dir === 1 ? { ...whole, right: mid } : { ...whole, left: mid } } : undefined
      // The page is taller than the screen, so a slanted fold still has paper to the screen's top and bottom.
      const tall = { ...rect, top: -vh, bottom: 2 * vh }
      const lift = grab ? 0 : vh * 0.2
      const spec = (() => {
        if (dir === -1 && !double) {
          // A page laid back: the previous one, from beyond the left edge.
          const rest = { x: vw, y }
          return { leaf: { section: sec, x: -next * g.stride, rect: tall }, rest, away: { x: -vw, y: y - lift }, startsFlat: false }
        }
        const spine = dir === 1 ? rect.left : rect.right
        const edge = dir === 1 ? rect.right : rect.left
        // Taken by its free edge, wherever the finger came down: a page held
        // mid-way would have the part beyond the finger lift at once.
        const held = edge + (dir === 1 ? -2 : 2)
        // Held near the spine, a page has little to travel.
        const rest = { x: dir === 1 ? Math.max(held, spine + 24) : Math.min(held, spine - 24), y }
        return { leaf: { section: sec, x, rect: tall }, rest, away: { x: 2 * spine - rest.x, y: y - lift }, startsFlat: true }
      })()
      // Back into the previous chapter: its last page is the leaf, which
      // takes laying the chapter out to find; the real one is put back at once.
      let before: HTMLElement | null = null
      if (dir === -1 && !double && !inChapter && nextSec) {
        before = nextSec
        show(nextSec)
        apply(Number.MAX_SAFE_INTEGER, 'instant')
        spec.leaf = { section: nextSec, x: -spread.current * g.stride, rect: tall }
      }
      const pt: PageTurn = pageTurn({
        ...spec,
        stay: stays,
        screen: rect,
        frame: el,
        layout,
        // A page taken is turned to the new one at once, under the leaf -
        // once the leaf is there to cover it.
        onReady: () => {
          if (!spec.startsFlat) return
          if (inChapter) apply(next, 'instant')
          else if (nextSec) {
            show(nextSec)
            apply(dir === 1 ? 0 : Number.MAX_SAFE_INTEGER, 'instant')
          }
        },
        onLand: (completed) => {
          if (turning.current === pt) turning.current = null
          if (completed && !spec.startsFlat) {
            if (before) {
              show(before)
              apply(Number.MAX_SAFE_INTEGER, 'instant')
            } else apply(next, 'instant')
          }
          if (!completed && spec.startsFlat) {
            if (current.current !== sec) show(sec)
            apply(at, 'instant')
          }
        },
      })
      if (before) {
        show(sec)
        apply(at, 'instant')
      }
      return { pt, spec }
    },
    [article, geometry, sections, apply, show],
  )

  const turn = useCallback(
    (dir: 1 | -1) => {
      if (!current.current) return
      // The reader took the page: the narration stops pulling it back
      // until "Back to the narration".
      cancelGlide()
      useReaderStore.getState().setFollowing(false)
      turning.current?.settle()
      turning.current = null
      // Counted again first: pictures that finished loading since the last
      // layout add columns without changing the box's size.
      const g = geometry()
      if (g && current.current) count.current = Math.max(1, Math.round((current.current.scrollWidth + g.gap) / g.stride))
      // A single page is turned like a book's; a spread slides.
      if (g && pagesLayout() === 'single' && !prefersReducedMotion()) {
        const curl = curlFor(dir)
        if (curl) {
          turning.current = curl.pt
          curl.pt.release(true)
          return
        }
      }
      const next = spread.current + dir
      if (next >= 0 && next < count.current) return apply(next, 'slide')
      const sec0 = current.current
      const all = sections()
      const sec = all[all.indexOf(sec0) + dir]
      if (!sec) return
      show(sec)
      // Backwards into a chapter lands on its last spread.
      apply(dir === 1 ? 0 : Number.MAX_SAFE_INTEGER, dir === 1 ? 'enter-next' : 'enter-previous')
    },
    [apply, sections, show, geometry, curlFor],
  )

  // On: lay the book out in spreads, opening at what was on screen.
  useLayoutEffect(() => {
    const el = article.current
    if (!el) return
    // Read before the layout changes: the words at the top of the column.
    const anchor = firstInView(el)
    el.setAttribute('data-pages', '')
    // A narrow touch screen (a tablet upright) shows one page whatever was saved;
    // keep it so, or turning the tablet would open the spread.
    if (window.matchMedia('(pointer: coarse) and (max-width: 767px)').matches) useReaderView.getState().setLayout('single')
    const layout = pagesLayout()
    el.setAttribute('data-pages-layout', layout)
    document.documentElement.setAttribute('data-pages-layout', layout)
    document.documentElement.setAttribute('data-reader-view', 'pages')
    setHost(document.getElementById('reading-root'))
    const all = sections()
    const start =
      (anchor && (anchor.startContainer instanceof Element ? anchor.startContainer : anchor.startContainer.parentElement)?.closest<HTMLElement>(SECTION)) || all[0]
    if (start) {
      show(start)
      if (anchor) {
        apply(spreadOf(anchor), 'instant')
        // The word the reader was at, not the top of the spread it falls on.
        holds.current = anchor
      } else apply(0, 'instant')
    }
    setPager({ reveal, shows })
    return () => {
      // Back to Scroll at the words the spread was showing.
      const sec = current.current
      const stride = sec ? el.clientWidth + (parseFloat(getComputedStyle(sec).columnGap) || 0) : 0
      const keep = sec ? wordAtSpread(sec, spread.current, stride) : null
      setPager(null)
      turning.current?.abort()
      turning.current = null
      el.removeAttribute('data-pages')
      el.removeAttribute('data-pages-layout')
      document.documentElement.removeAttribute('data-pages-layout')
      el.removeAttribute('data-turn')
      el.style.removeProperty('--pages-x')
      current.current?.removeAttribute('data-current')
      current.current = null
      document.documentElement.removeAttribute('data-reader-view')
      setPosition(null)
      if (keep?.startContainer.isConnected) {
        root.scrollTo(readingLineTarget(keep, PLACE_LINE, root))
        handedToScroll = keep
      }
    }
    // Once per entry into Pages; the callbacks are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // One page or two: the box changes size, which lays the spread out again.
  useEffect(() => {
    const sync = () => {
      article.current?.setAttribute('data-pages-layout', pagesLayout())
      document.documentElement.setAttribute('data-pages-layout', pagesLayout())
    }
    // The width too: turning a phone upright is one page, and back is what was chosen.
    const narrow = window.matchMedia('(max-width: 767px)')
    narrow.addEventListener('change', sync)
    const off = useReaderView.subscribe((s, prev) => {
      if (s.layout !== prev.layout) sync()
    })
    return () => {
      narrow.removeEventListener('change', sync)
      off()
    }
  }, [article])

  // A new type size, a resize: the spread is laid out again around what it showed.
  useEffect(() => {
    const el = article.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let first = true
    const observer = new ResizeObserver(() => {
      if (first) return void (first = false)
      relayout()
    })
    observer.observe(el)
    if (current.current) observer.observe(current.current)
    // A picture loading lengthens the chapter sideways, which no box resize reports.
    const loaded = (e: Event) => {
      if (e.target instanceof HTMLImageElement && current.current?.contains(e.target)) relayout()
    }
    el.addEventListener('load', loaded, true)
    // A new gutter (the margins setting) changes the stride without
    // resizing either box when the window, not the measure, sets the width.
    const settings = new MutationObserver(() => relayout())
    const root = document.getElementById('reading-root')
    if (root) settings.observe(root, { attributes: true, attributeFilter: ['style'] })
    return () => {
      settings.disconnect()
      observer.disconnect()
      el.removeEventListener('load', loaded, true)
    }
  }, [article, relayout])

  // The words the reader is on can move without the box changing size: a
  // font arrives, the book's own styles apply, a neighbouring chapter takes
  // its place. None of those resize anything the observer above watches, and
  // on a slow connection they land after the book has opened - the spread
  // kept its number while the words moved off it, a page early or late.
  // So for the first fifteen seconds the held words are checked every frame, and
  // again whenever a font finishes loading.
  useEffect(() => {
    const check = () => {
      const held = holds.current
      if (!held?.startContainer.isConnected || !current.current) return
      if (spreadOf(held) !== spread.current) relayout()
    }
    document.fonts?.addEventListener('loadingdone', check)
    const until = performance.now() + 15000
    let frame = 0
    const tick = () => {
      check()
      if (performance.now() < until) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      document.fonts?.removeEventListener('loadingdone', check)
      cancelAnimationFrame(frame)
    }
  }, [relayout, spreadOf])

  // A chapter the page held back is a placeholder until it arrives, and it
  // arrives as a new element in the placeholder's place. A link into it
  // (or a turn onto it) shows the placeholder, so without this the chapter
  // that comes is never the one showing and the page stays blank.
  useEffect(() => {
    const el = article.current
    if (!el) return
    const observer = new MutationObserver(() => {
      const gone = current.current
      if (!gone || gone.isConnected) return
      const id = gone.getAttribute('data-chapter-id')
      const sec = sections().find((s) => s.getAttribute('data-chapter-id') === id)
      if (!sec) return
      current.current = null
      show(sec)
      apply(0, 'instant')
    })
    observer.observe(el, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [article, sections, show, apply])

  // Keys: ←/→ and PageUp/PageDown turn. Shift+←/→ stay the transport's
  // (sentences), and anything typed into a field stays the field's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      if (t && (t.closest('input, textarea, select, [contenteditable="true"], [role="slider"]') || t.isContentEditable)) return
      if (document.querySelector('dialog[open]')) return
      const dir = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0
      if (!dir) return
      e.preventDefault()
      turn(dir)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [turn])

  // A finger drags the page: the crease follows it, and letting go takes
  // the page over or lays it back, by how far and how fast it went.
  useEffect(() => {
    const el = article.current
    if (!el) return
    type Drag = {
      id: number
      x0: number
      y0: number
      dir: 0 | 1 | -1
      curl: ReturnType<typeof curlFor>
      dx0: number
      dy0: number
      trail: { x: number; y: number; t: number }[]
    }
    let drag: Drag | null = null
    const down = (e: PointerEvent) => {
      // A spread is turned by its buttons; only the single page is dragged.
      if (e.pointerType === 'mouse' || !e.isPrimary || el.getAttribute('data-pages-layout') !== 'single') return
      // The page is turned from anywhere on the reading surface, the margins included,
      // but not from a control, a link, or whatever is open over it.
      const t = e.target instanceof Element ? e.target : null
      if (!t || (!el.contains(t) && !t.closest('#reading-root, main') && t !== document.body && t !== document.documentElement) || t.closest('a,button,input,textarea,select,dialog,[role="dialog"],[role="slider"],[data-chrome],[data-mark]')) return
      if (document.querySelector('dialog[open]')) return
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dir: 0, curl: null, dx0: 0, dy0: 0, trail: [] }
    }
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const dx = e.clientX - drag.x0
      const dy = e.clientY - drag.y0
      if (!drag.dir) {
        if (Math.hypot(dx, dy) < 10) return
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || window.getSelection()?.isCollapsed === false) {
          drag = null
          return
        }
        drag.dir = dx < 0 ? 1 : -1
        drag.dx0 = dx
        drag.dy0 = dy
        cancelGlide()
        useReaderStore.getState().setFollowing(false)
        // A tap shows the chrome and leaves a page that is going home alone;
        // only a drag takes over.
        turning.current?.settle()
        turning.current = null
        if (!prefersReducedMotion()) {
          const count0 = current.current
          if (count0) {
            const g = geometry()
            if (g) count.current = Math.max(1, Math.round((count0.scrollWidth + g.gap) / g.stride))
          }
          drag.curl = curlFor(drag.dir, { x: drag.x0, y: drag.y0 })
          if (drag.curl) turning.current = drag.curl.pt
        }
        try {
          el.setPointerCapture(e.pointerId)
        } catch {
          // Not capturable: the drag still follows the page.
        }
      }
      drag.trail.push({ x: e.clientX, y: e.clientY, t: e.timeStamp })
      if (drag.trail.length > 6) drag.trail.shift()
      if (!drag.curl) return
      const { rest, away, startsFlat } = drag.curl.spec
      const from = startsFlat ? rest : away
      const lo = Math.min(rest.x, away.x)
      const hi = Math.max(rest.x, away.x)
      drag.curl.pt.drag({
        x: Math.min(hi, Math.max(lo, from.x + dx - drag.dx0)),
        y: from.y + (dy - drag.dy0) * 0.6,
      })
    }
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const d = drag
      drag = null
      if (!d.dir) return
      const dx = e.clientX - d.x0
      if (!d.curl) {
        // No curl to follow (reduced motion, an edge, back into a chapter).
        if (Math.abs(dx) > 48 && e.type === 'pointerup') turn(d.dir)
        return
      }
      // iOS sends no move while the finger rests, so only the last moments count.
      const recent = d.trail.filter((q) => e.timeStamp - q.t < 100)
      const first = recent[0]
      const last = recent[recent.length - 1]
      const dt = recent.length > 1 ? last.t - first.t : 0
      const v = dt > 0 ? (last.x - first.x) / dt : 0
      const flick = -d.dir * v > 0.4
      const against = d.dir * v > 0.4
      const complete =
        e.type === 'pointerup' && !against && (d.curl.pt.progress() > 0.18 || (flick && d.curl.pt.progress() > 0.02))
      d.curl.pt.release(complete, dt > 0 ? { x: v, y: ((last.y - first.y) / dt) * 0.6 } : undefined)
    }
    // On the document, so a finger down in the margin is followed too.
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
    }
  }, [article, turn, curlFor, geometry])

  // The buttons show as the pointer nears them; on touch they always show.
  useEffect(() => {
    const q = window.matchMedia?.('(pointer: coarse)')
    setCoarse(Boolean(q?.matches))
    // Any movement of the pointer brings both up for a moment; near an edge,
    // that edge's stays up.
    let idle: ReturnType<typeof setTimeout> | undefined
    const move = (e: PointerEvent) => {
      const box = article.current?.getBoundingClientRect()
      if (!box || e.pointerType === 'touch') return
      const left = Math.abs(e.clientX - (box.left - 32)) < NEAR_PX
      const right = Math.abs(e.clientX - (box.right + 32)) < NEAR_PX
      setNear({ left: true, right: true })
      clearTimeout(idle)
      idle = setTimeout(() => setNear({ left, right }), 1800)
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      clearTimeout(idle)
      window.removeEventListener('pointermove', move)
    }
  }, [article])

  if (!host) return null
  return createPortal(
    // At the reading size, so the buttons' `ch` arithmetic is the spread's.
    <div data-pages-turns="" data-chrome className="pointer-events-none text-[length:var(--reading-size,1.1875rem)]">
      <TurnButton side="left" label={t('pages.previous')} disabled={edges.first} visible={coarse || near.left} onTurn={() => turn(-1)} />
      <TurnButton side="right" label={t('pages.next')} disabled={edges.last} visible={coarse || near.right} onTurn={() => turn(1)} />
    </div>,
    host,
  )
}

/**
 * The first words showing on the spread: the place Scroll opens at when the
 * reader leaves Pages. Found by geometry, not by a point under the pointer,
 * which an open sheet would answer for.
 */
/**
 * The word Pages last gave to Scroll. Scroll holds it mid-line, and the first
 * word on that line can be on the spread before, so a reader sent straight
 * back would land a spread early. While it is still where it was put, it is
 * the place; anywhere else, the reader has moved and the line decides.
 */
let handedToScroll: Range | null = null

function firstInView(article: HTMLElement): Range | null {
  const area = readingArea()
  const handed = handedToScroll
  handedToScroll = null
  if (handed?.startContainer.isConnected) {
    const at = handed.getBoundingClientRect().top
    const line = area.top + area.height * PLACE_LINE
    if (Math.abs(at - line) < 4) return handed
  }
  const top = area.top
  const section = Array.from(article.querySelectorAll<HTMLElement>(SECTION)).find((sec) => sec.getBoundingClientRect().bottom > top)
  // The line a word is landed on, not the top of the screen: Scroll puts it
  // there, and the lines above it are a spread's worth on a boundary.
  return section ? wordAtLine(section, top + area.height * PLACE_LINE + 2) : null
}

function TurnButton({
  side,
  label,
  disabled,
  visible,
  onTurn,
}: {
  side: 'left' | 'right'
  label: string
  disabled: boolean
  visible: boolean
  onTurn: () => void
}) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onTurn}
      data-side={side}
      // Frosted: the one place blur is allowed, a control floating at the
      // edge of moving text. Shown by proximity, and by keyboard focus.
      className={`pages-turn press pointer-events-auto fixed top-1/2 z-20 grid h-12 w-12 -translate-y-1/2 place-items-center glass transition-opacity duration-300 ease-[var(--ease-out)] focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:pointer-events-none disabled:opacity-0 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <Icon aria-hidden className="h-5 w-5" />
    </button>
  )
}
