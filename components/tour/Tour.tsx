'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useRunStore } from '@/stores/runStore'
import { useReaderChrome } from '@/stores/readerChromeStore'
import type { TourName } from '@/lib/tour/db'
import { markTourSeenHere, tourSeenHere } from '@/lib/tour/seen'
import { TOURS, type TourStep } from './steps'
import { placeTourCard, type Box } from './place'
import { continueInto, leave, moreAfter, openedByTour } from './chain'

/** The page's own arrival motion (--dur-arrive, 560ms) settles before the tour starts. */
const START_DELAY_MS = 600
/** Room round the spotlit element. */
const PAD = 6

/**
 * The control a step points at. A control can have two homes - the reader's
 * menu is in the desktop bar and on the phone's round button, one of them
 * display:none at any width - so the one laid out wins over the first found.
 */
const anchorOf = (step: TourStep) => {
  const all = [...document.querySelectorAll<HTMLElement>(`[data-tour="${step.anchor}"]`)]
  return all.find((el) => el.getClientRects().length > 0) ?? all[0] ?? null
}

/**
 * On the page now: in the DOM, laid out (not display:none at this width, as
 * the header's desktop-only controls are on a phone), and not inert.
 */
function present(el: HTMLElement | null): el is HTMLElement {
  return Boolean(el && el.getClientRects().length > 0 && !el.closest('[inert]'))
}

/**
 * What the spotlight goes round. A control with no box of its own stands
 * for what is inside it: in Pages view the reading column's page is fixed
 * to the window, which left the column 0px tall and the spotlight a hairline.
 */
function boxed(el: HTMLElement): HTMLElement {
  const empty = (e: Element) => {
    const r = e.getBoundingClientRect()
    return r.width === 0 || r.height === 0
  }
  if (!empty(el)) return el
  return ([...el.querySelectorAll<HTMLElement>('*')].find((e) => !empty(e)) as HTMLElement | undefined) ?? el
}

/** The nearest ancestor that scrolls, which is what can hide part of a control. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

/** The part of the window a control can be seen in: the window, cut to its scroller. */
function visibleBox(el: HTMLElement): Box {
  const box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  const scroller = scrollerOf(el)
  if (!scroller) return box
  const r = scroller.getBoundingClientRect()
  return {
    left: Math.max(box.left, r.left),
    top: Math.max(box.top, r.top),
    right: Math.min(box.right, r.right),
    bottom: Math.min(box.bottom, r.bottom),
  }
}

/** The sheet a sheet's tour plays over: the one open now, the topmost. */
const openSheet = () => [...document.querySelectorAll<HTMLDialogElement>('dialog.sheet[open]')].at(-1) ?? null

/**
 * Something else already has the reader's attention. A tour of a sheet
 * is the exception: the sheet is the open dialog it is there to explain,
 * and the Studio's own tour may well start while a run is going.
 */
const busy = (inSheet: boolean) =>
  !inSheet &&
  (useRunStore.getState().phase !== 'idle' ||
    document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null)

/**
 * The first-run tour for one page: a spotlight on one control at a time and
 * a short card beside it, with Back, Next and Skip.
 *
 * Shown only when the server says this account has not seen it (`pending`),
 * and only once nothing else is going on (a run, an open sheet). Steps whose
 * control is not on the page at this width are left out rather than pointed
 * at nothing. Finishing or skipping records it for the account, so another
 * device does not tour again; Settings can replay it.
 *
 * Dependency-free on purpose: focus, Escape and the reading order are ours
 * to get right, and the popover reuses the mark popover's placement.
 */
export function Tour({
  name,
  pending,
  active = true,
  inSheet = false,
  then = [],
}: {
  name: TourName
  pending: boolean
  /** Whether what it tours is on screen now: a sheet's tour waits for the sheet. */
  active?: boolean
  /**
   * Tours a sheet. A sheet is a modal dialog in the top layer, above
   * anything a page can stack, and it makes the rest of the page inert; so
   * this tour is a modal dialog of its own, opened after the sheet, which
   * puts it above the sheet and leaves it the one thing that answers.
   */
  inSheet?: boolean
  /**
   * The panels' tours to go on into once this one is done, opening each
   * panel in turn: only those this account has not seen.
   */
  then?: readonly TourName[]
}) {
  const t = useTranslations('misc')
  const [steps, setSteps] = useState<TourStep[] | null>(null)
  const [at, setAt] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [card, setCard] = useState<{ left: number; top: number } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const primary = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // The sheet closed under it: put away, not finished, so it is offered
    // again the next time the sheet opens.
    if (!active) {
      setSteps(null)
      setAt(0)
      // Closed by the reader mid-tour: the tour's own run of panels stops.
      if (openedByTour(name)) leave(name, null, true)
      return
    }
    if (!pending || tourSeenHere(name)) return
    const id = window.setTimeout(() => {
      if (busy(inSheet)) return
      const available = TOURS[name].filter((s) => present(anchorOf(s)))
      if (available.length > 0) setSteps(available)
      // Opened for a tour with nothing in it to show: put it away again.
      else if (openedByTour(name)) leave(name, openSheet(), false)
    }, START_DELAY_MS)
    return () => window.clearTimeout(id)
  }, [pending, name, active, inSheet])

  const step = steps?.[at]

  // The reader's bar hides while reading; a tour pointing into it holds it
  // on screen until the tour is done.
  const touring = steps !== null
  useEffect(() => {
    if (name !== 'reader' || !touring) return
    useReaderChrome.getState().setPinned(true)
    return () => useReaderChrome.getState().setPinned(false)
  }, [name, touring])

  const finish = useCallback((skipped: boolean) => {
    setSteps(null)
    markTourSeenHere(name)
    if (!skipped && then.length > 0) continueInto(then)
    leave(name, inSheet ? openSheet() : null, skipped)
    void fetch('/api/settings/tour', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tour: name }),
      keepalive: true,
    }).catch(() => {})
  }, [name, then, inSheet])

  // Where the spotlight and the card go, kept up with scrolling and resizing.
  const measure = useCallback(() => {
    if (!step) return
    const found = anchorOf(step)
    if (!present(found)) return
    const el = boxed(found)
    const full = el.getBoundingClientRect()
    // Only the part that can be seen: the reading column is the whole book
    // tall, and a sheet's control may be partly scrolled out of its sheet.
    const seen = visibleBox(el)
    const top = Math.max(full.top, seen.top)
    const bottom = Math.min(full.bottom, seen.bottom)
    const r = new DOMRect(full.left, top, full.width, Math.max(0, bottom - top))
    setRect(r)
    const size = cardRef.current
      ? { width: cardRef.current.offsetWidth, height: cardRef.current.offsetHeight }
      : { width: 320, height: 160 }
    const sheet = el.closest('dialog')?.getBoundingClientRect() ?? null
    setCard(
      placeTourCard(
        { left: r.left - PAD, top: r.top - PAD, right: r.right + PAD, bottom: r.bottom + PAD },
        size,
        { width: window.innerWidth, height: window.innerHeight },
        sheet,
      ),
    )
  }, [step])

  useLayoutEffect(() => {
    if (!step) return
    // Brought wholly into view - in its sheet's own scroll too: the
    // Studio's More options sat half under the sheet's bottom edge - but
    // only if it fits there. Centring the reading column, which is the
    // whole book tall, scrolled the reader from their place to the middle
    // of the book.
    const found = anchorOf(step)
    if (found) {
      const el = boxed(found)
      const r = el.getBoundingClientRect()
      const seen = visibleBox(el)
      const hidden = r.top < seen.top || r.bottom > seen.bottom
      if (hidden && r.height < seen.bottom - seen.top) el.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    measure()
    // Again once the card has its real size.
    const id = requestAnimationFrame(measure)
    primary.current?.focus()
    window.addEventListener('resize', measure)
    // Captured, so a sheet's own scrolling moves the spotlight too.
    window.addEventListener('scroll', measure, { passive: true, capture: true })
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, { capture: true })
    }
  }, [step, measure])

  if (!steps || !step) return null
  const last = at === steps.length - 1

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      finish(true)
      return
    }
    // Focus stays in the card while it is up.
    if (e.key === 'Tab' && cardRef.current) {
      const items = Array.from(cardRef.current.querySelectorAll<HTMLElement>('button'))
      const i = items.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1
      e.preventDefault()
      items[next]?.focus()
    }
  }

  const tour = (
    <div className="fixed inset-0 z-[60]" onKeyDown={onKeyDown}>
      {/* The spotlight: everything but the control is dimmed by its shadow. */}
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-float shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] ring-2 ring-[var(--focus)] motion-safe:transition-all motion-safe:duration-300 motion-safe:ease-[var(--ease-out)]"
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
      ) : null}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className="fixed w-[min(20rem,calc(100vw-2rem))] rounded-float border border-rule bg-ground p-4 text-ink shadow-float"
        style={card ? { left: card.left, top: card.top } : { left: 16, bottom: 16 }}
      >
        {/* A tour of one step has no count to give and nothing to skip. */}
        {steps.length > 1 ? (
          <p className="font-text text-[13px] text-ink-faint tnum" aria-live="polite">
            {t('tour.count', { current: at + 1, total: steps.length })}
          </p>
        ) : null}
        <h2 id="tour-title" className={`${steps.length > 1 ? 'mt-1' : ''} font-text text-base font-semibold`}>
          {t(`tour.${name}.${step.key}.title`)}
        </h2>
        <p id="tour-body" className="mt-1.5 text-sm leading-relaxed text-ink-soft">
          {t(`tour.${name}.${step.key}.body`)}
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          {steps.length > 1 ? (
            <button
              type="button"
              onClick={() => finish(true)}
              className="press mr-auto font-text text-[13px] text-ink-soft underline decoration-rule-strong underline-offset-4 hover:text-ink"
            >
              {t('tour.skip')}
            </button>
          ) : null}
          {at > 0 ? (
            <button
              type="button"
              onClick={() => setAt(at - 1)}
              className="press h-8 rounded-control border border-rule px-3 font-text text-[13px] text-ink hover:border-rule-strong"
            >
              {t('tour.back')}
            </button>
          ) : null}
          <button
            ref={primary}
            type="button"
            onClick={() => (last ? finish(false) : setAt(at + 1))}
            className="press h-8 rounded-control bg-ink px-3.5 font-text text-[13px] font-semibold text-ground hover:opacity-90"
          >
            {last && then.length === 0 && !moreAfter(name) ? t('tour.done') : t('tour.next')}
          </button>
        </div>
      </div>
    </div>
  )

  if (!inSheet) return tour
  return (
    <dialog
      ref={(d) => {
        if (d && !d.open) d.showModal()
      }}
      aria-label={t('tour.label')}
      // Escape is the tour's, as everywhere: skip, not close the sheet.
      onCancel={(e) => {
        e.preventDefault()
        finish(true)
      }}
      className="m-0 h-full max-h-none w-full max-w-none overflow-visible bg-transparent p-0 backdrop:bg-transparent"
    >
      {tour}
    </dialog>
  )
}
