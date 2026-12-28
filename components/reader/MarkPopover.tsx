'use client'

import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Check, Trash2, Underline, Highlighter, StickyNote, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ReaderMark } from './ReaderPane'
import { placePopover, type Bounds } from '@/lib/reader/popover-place'
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'
import { ScrollRootContext } from '@/lib/reader/scroll-root'

// `line` is the saturated edge each swatch wears. The mark fills are pale
// on paper and near-black on ink, so on their own they vanish from the bar.
// Each swatch is the saturated line colour, not the pale fill it marks with:
// the fills vanish against the bar on both grounds.
const COLOURS: { key: ReaderMark['colour']; line: string }[] = [
  { key: 'yellow', line: 'var(--mark-yellow-line)' },
  { key: 'green', line: 'var(--mark-green-line)' },
  { key: 'blue', line: 'var(--mark-blue-line)' },
  { key: 'pink', line: 'var(--mark-pink-line)' },
  { key: 'purple', line: 'var(--mark-purple-line)' },
]

export type PopoverTarget = {
  /** The selection's horizontal centre, in viewport coordinates. */
  x: number
  /** The selection's top and bottom edges, so the popover can sit on either side. */
  top: number
  bottom: number
  /** Present when an existing mark was tapped, absent for a fresh selection. */
  mark?: ReaderMark
  /**
   * The word the tap landed on, when a mark was tapped. "Listen from here"
   * starts there, not at the mark's first word.
   */
  listenAt?: { chunkId: string; start: number }
  /** Where the tap landed, for "Play from here" on a touch screen. */
  tap?: { x: number; y: number }
}

/**
 * The five colours, an underline, and somewhere to say why.
 *
 * Follows the selection rather than living in a sidebar, because
 * marking is done in the middle of reading and a trip to the edge of
 * the screen is a trip out of the sentence.
 *
 * Every control is a real button: this has to work by tap as well as by
 * pointer, and a touch screen never delivers a hover.
 */
export function MarkPopover({
  target,
  onPick,
  onNote,
  onDelete,
  onDismiss,
  onPlaced,
  docked = false,
  focusNote = true,
  ref: outer,
}: {
  target: PopoverTarget
  /**
   * A touch screen's version: a bar along the bottom of the screen rather
   * than a card beside the words. The system's own selection menu (Copy,
   * Look up) appears beside the words and cannot be hidden, so a card there
   * sat under or over it. The bottom edge is the one place the system never
   * puts it, and where a thumb already is.
   */
  docked?: boolean
  /**
   * Whether the note box takes focus when it opens. Off only for the
   * landing page's demo, which opens it on a loop and must not pull the
   * visitor's focus (or their page) to it.
   */
  focusNote?: boolean
  /** For the presence hook that plays this out when it closes. */
  ref?: Ref<HTMLDivElement>
  onPick: (colour: ReaderMark['colour'], style: ReaderMark['style']) => void
  onNote: (note: string) => void
  onDelete: () => void
  onDismiss: () => void
  /**
   * Told where the popover landed (viewport coordinates), so "Play from
   * here" can sit on top of it rather than on the words it covers.
   */
  onPlaced?: (rect: { x: number; top: number; bottom: number } | null) => void
}) {
  const t = useTranslations('reader')
  const existing = target.mark
  // A mark's style is a SET now, not a single choice - 'both' carries
  // both. Each toggle below asks only about its own half of that set.
  const hasHighlight = existing?.style === 'highlight' || existing?.style === 'both'
  const hasUnderline = existing?.style === 'underline' || existing?.style === 'both'
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState(existing?.note ?? '')
  // Not a fixed id: the landing page can show two of these at once.
  const noteId = useId()
  const box = useRef<HTMLDivElement | null>(null)
  const setBox = (el: HTMLDivElement | null) => {
    box.current = el
    if (typeof outer === 'function') outer(el)
    else if (outer) (outer as { current: HTMLDivElement | null }).current = el
  }
  const [place, setPlace] = useState<Placed | null>(null)
  const keyboard = useKeyboardInset(docked)
  const stage = useContext(ScrollRootContext)

  // Measured after every layout that can change the size - opening the note
  // box makes it much taller - and placed by placePopover. Hidden until
  // then, so it never flashes at an unclamped position first.
  useLayoutEffect(() => {
    const el = box.current
    if (!el || docked) return
    setPlace(placeInFrame(target, { width: el.offsetWidth, height: el.offsetHeight }, stage?.current ?? null))
  }, [target, writing, docked, stage])

  useLayoutEffect(() => {
    const el = box.current
    if (!onPlaced) return
    if (!el || docked || !place) return onPlaced(null)
    const r = el.getBoundingClientRect()
    onPlaced({ x: r.left + r.width / 2, top: r.top, bottom: r.bottom })
    return () => onPlaced(null)
  }, [place, docked, onPlaced])

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) onDismiss()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss()
    }
    // Deferred a tick: the pointerup that finished the selection would
    // otherwise be the click that closes this immediately.
    const id = setTimeout(() => document.addEventListener('mousedown', away), 0)
    document.addEventListener('keydown', escape)
    return () => {
      clearTimeout(id)
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [onDismiss])

  return (
    <div
      ref={setBox}
      data-dismissable
      role="dialog"
      aria-label={existing ? t('markPopover.editMark') : t('markPopover.markPassage')}
      // Pressing the bar must not take the selection away: the system
      // clears it on a press elsewhere, and the words being marked would
      // vanish from under the colour chosen for them. The note box still
      // takes focus, so it is let through.
      onMouseDown={docked ? (e) => (e.target as HTMLElement).closest('textarea') || e.preventDefault() : undefined}
      style={
        docked
          ? { bottom: `calc(var(--float-bottom) + ${keyboard}px)` }
          : place
          ? {
              left: place.left,
              top: place.top,
              // Grows out of the words it is about: from its foot when it
              // sits above them, from its head when it sits below.
              transformOrigin: place.above ? '50% 100%' : '50% 0%',
            }
          : { left: 0, top: 0, visibility: 'hidden' }
      }
      className={
        docked
          ? 'mark-bar m-rise fixed inset-x-3 z-50 mx-auto max-w-md rounded-float p-2 [animation-duration:200ms]'
          : `mark-bar ${place?.above ? 'm-pop-up' : 'm-pop'} fixed z-50 w-max ${writing ? 'rounded-float' : 'rounded-full'} px-2 py-1.5`
      }
    >
      {/* Docked, the colours take the top row and the tools the second:
          eleven thumb-sized targets do not fit across a phone. */}
      <div className={docked ? 'flex flex-wrap items-center gap-0.5 [&_button]:h-11 [&_button]:w-11' : 'flex items-center gap-0.5'}>
        {/* The swatches arrive one after another, left to right. */}
        <div
          className={`m-stagger flex items-center gap-1 px-0.5 ${docked ? 'mb-1 w-full justify-between border-b border-rule pb-1.5' : ''}`}
        >
          {COLOURS.map((c, i) => {
            const chosen = existing?.colour === c.key
            const label = t(`colours.${c.key}`)
            return (
              <button
                key={c.key}
                type="button"
                aria-label={label}
                data-demo={`colour-${c.key}`}
                aria-pressed={chosen}
                data-tip={label}
                style={{ '--i': i, backgroundColor: c.line } as React.CSSProperties}
                onClick={() => onPick(c.key, existing?.style ?? 'highlight')}
                className="press grid h-8 w-8 place-items-center rounded-full transition-transform duration-200 hover:scale-110"
              >
                {/* The chosen colour is marked by a tick, not by a border a
                    shade darker than the others. */}
                {chosen ? <Check aria-hidden className="m-fade h-3.5 w-3.5 text-ground" strokeWidth={2.5} /> : null}
              </button>
            )
          })}
        </div>

        {docked ? null : <span aria-hidden className="mx-1 h-6 w-px bg-ink/20" />}

        {/* Two independent toggles, not one switch. A single toggle used to
            SET underline and nothing could set it back - and before that,
            it could only ever replace a highlight, never join it. A mark
            can be highlighted, underlined, or both, so each button asks
            about only its own half and leaves the other alone. Highlight
            only appears once a mark exists: on a fresh selection a colour
            swatch already makes the highlight, so there is nothing yet for
            this one to toggle. */}
        {existing && (
          <button
            type="button"
            aria-label={t('markPopover.highlight')}
            data-tip={hasHighlight ? t('markPopover.removeHighlight') : t('markPopover.highlight')}
            aria-pressed={hasHighlight}
            // Disabled, not hidden: turning off a mark's last style would
            // leave nothing marked at all. Removing a mark entirely is what
            // the trash button is for.
            disabled={hasHighlight && !hasUnderline}
            onClick={() =>
              onPick(existing.colour, hasHighlight ? 'underline' : hasUnderline ? 'both' : 'highlight')
            }
            className={`press grid h-8 w-8 place-items-center rounded-control hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent ${
              hasHighlight ? 'bg-ground-active text-ink' : 'text-ink-soft'
            }`}
          >
            <Highlighter aria-hidden className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          aria-label={t('markPopover.underline')}
          data-tip={!existing ? t('markPopover.underline') : hasUnderline ? t('markPopover.removeUnderline') : t('markPopover.underline')}
          aria-pressed={hasUnderline}
          disabled={!!existing && hasUnderline && !hasHighlight}
          onClick={() =>
            onPick(
              existing?.colour ?? 'yellow',
              !existing ? 'underline' : hasUnderline ? 'highlight' : hasHighlight ? 'both' : 'underline',
            )
          }
          className={`press grid h-8 w-8 place-items-center rounded-control hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent ${
            hasUnderline ? 'bg-ground-active text-ink' : 'text-ink-soft'
          }`}
        >
          <Underline aria-hidden className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label={note ? t('markPopover.editNote') : t('markPopover.addNote')}
          data-demo="add-note"
          aria-expanded={writing}
          data-tip={note ? t('markPopover.editNote') : t('markPopover.addNote')}
          onClick={() => setWriting((w) => !w)}
          className={`press grid h-8 w-8 place-items-center rounded-control hover:bg-ground-sunk ${
            note || writing ? 'bg-ground-active text-ink' : 'text-ink-soft'
          }`}
        >
          <StickyNote aria-hidden className="h-4 w-4" />
        </button>

        {existing && (
          <button
            type="button"
            aria-label={t('markPopover.removeMark')}
            data-tip={t('markPopover.remove')}
            data-tip-align="end"
            onClick={onDelete}
            className="press grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-failed"
          >
            <Trash2 aria-hidden className="h-4 w-4" />
          </button>
        )}

        {docked && (
          <button
            type="button"
            aria-label={t('markPopover.close')}
            onClick={onDismiss}
            className="press ml-auto grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        )}
      </div>

      {writing && (
        <div className="m-rise mt-1.5 border-t border-rule px-0.5 pt-2 [animation-duration:280ms]">
          <label htmlFor={noteId} className="sr-only">
            {t('markPopover.note')}
          </label>
          <textarea
            id={noteId}
            autoFocus={focusNote}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder={t('markPopover.notePlaceholder')}
            className="block w-full min-w-[min(18rem,100%)] resize-none rounded-control border border-field-edge bg-ground p-2.5 text-[15px] leading-relaxed text-ink transition-colors duration-200 placeholder:text-ink-faint focus-visible:border-reading"
          />
          <button
            data-demo="save-note"
            type="button"
            onClick={() => {
              onNote(note)
              setWriting(false)
            }}
            className="press mt-1.5 inline-flex h-8 w-full items-center justify-center rounded-control bg-ink px-3 font-text text-[13px] font-semibold text-ground hover:opacity-90"
          >
            {t('markPopover.saveNote')}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * How far the on-screen keyboard reaches up the screen, so the docked bar
 * sits on it rather than behind it: a fixed element keeps to the layout
 * viewport, which the keyboard covers on iOS.
 */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!active || !vv) return
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)))
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [active])
  return inset
}

/**
 * The viewport less what floats over it: the sticky running head at the
 * top, the transport at the bottom (which publishes its own height).
 */
export function visibleBounds(): Bounds {
  const head = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
  const bar = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(PLAYER_BAR_HEIGHT_VAR),
  )
  return {
    top: Math.max(0, head),
    bottom: window.innerHeight - (Number.isFinite(bar) ? bar : 0),
    left: 0,
    right: window.innerWidth,
  }
}

/** A popover's place, in the coordinates `position: fixed` resolves against. */
export type Placed = { left: number; top: number; above: boolean }

/**
 * Places a popover by placePopover, against the window - or, inside a
 * reader stage (components/landing/stage/ReaderStage.tsx), against the
 * stage.
 *
 * The anchor is measured in window coordinates, but a stage's transform
 * makes the stage the box `position: fixed` resolves against, so a place
 * worked out for the window landed offset by wherever the stage sits on
 * the landing, and its `contain: paint` clipped it. Inside a stage the
 * popover is kept to the stage's box and the stage's corner is subtracted.
 * `stage` is the stage's scroller, from ScrollRootContext; null, as in the
 * reader on its own page, places against visibleBounds() exactly as before.
 */
export function placeInFrame(
  anchor: { x: number; top: number; bottom: number },
  size: { width: number; height: number },
  stage: HTMLElement | null,
): Placed {
  const frame = stage ? (stage.closest('.reader-stage') ?? stage).getBoundingClientRect() : null
  const bounds: Bounds = frame
    ? { top: frame.top, bottom: frame.bottom, left: frame.left, right: frame.right }
    : visibleBounds()
  const at = placePopover(anchor, size, bounds)
  return {
    left: at.left - (frame?.left ?? 0),
    top: at.top - (frame?.top ?? 0),
    above: at.top < anchor.top,
  }
}

