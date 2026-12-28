/**
 * The one way this page scrolls itself.
 *
 * Following the narration, "Back to the narration", jumping to a chapter
 * from the contents and jumping to a note all used to move differently: an
 * eased tween that restarted from rest on every sentence, a native hash
 * jump, and an instant scrollIntoView. Three motions for one gesture read as
 * three products. This is a single critically damped spring shared by all
 * of them, so a new target bends the motion already under way instead of
 * stopping it dead, and a jump of many pages dips the text and lands rather
 * than pouring every page in between past the reader.
 */
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'
import { WINDOW_ROOT, type ScrollRoot } from './scroll-root'

/**
 * Where a line comes to rest, as a share of the reading area - the band
 * between the running head and the transport. A little above the middle,
 * where the eye sits when reading down a page.
 */
export const READING_LINE = 0.36
/**
 * Where the first word of a place sits when a view lands on it: just under
 * the header, so the words saved from the top of the page come back to the
 * top of the page, and Scroll and Pages hand the same word to each other.
 */
export const PLACE_LINE = 0.12

/**
 * How far below the running head a chapter jump puts the chapter's top, in
 * px. Also where the head reads which chapter is on screen, so a chapter
 * jumped to is the one it names - even a part title too short to reach the
 * reading line before the next chapter does.
 */
export const CHAPTER_LANDING_PX = 24

/**
 * How quickly a glide settles, in seconds. A critically damped spring
 * reaches its target in about three of these and never overshoots.
 */
const SMOOTH_TIME = 0.24

/**
 * Past this many viewports the column dips, the page moves most of the way
 * at once, and the last stretch glides in as the text returns.
 */
const LONG_JUMP_VIEWPORTS = 1.25

/**
 * A critically damped spring step (the SmoothDamp integrator).
 *
 * Unlike restarting an eased tween, it carries its VELOCITY into a new
 * target, which is what keeps a retarget from reading as a stutter.
 */
export function springStep(
  current: number,
  target: number,
  velocity: number,
  dt: number,
  smoothTime = SMOOTH_TIME,
): [position: number, velocity: number] {
  const omega = 2 / smoothTime
  const x = omega * dt
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = current - target
  const temp = (velocity + omega * change) * dt
  const nextVelocity = (velocity - omega * temp) * decay
  const next = target + (change + temp) * decay
  // Never past the target: a critically damped spring should not, and a
  // large dt can make the discrete step do it anyway.
  if (target - current > 0 === next > target) return [target, 0]
  return [next, nextVelocity]
}

/**
 * The band of the viewport the text is actually readable in, in viewport
 * coordinates. Inside a stage (see scroll-root.ts) it is the band of the
 * stage's box instead, under the stage's own running head; the transport's
 * height is read from the stage too, so a stage can set its own.
 */
export function readingArea(root: ScrollRoot = WINDOW_ROOT): { top: number; height: number } {
  const box = root.el
  const boxTop = box ? box.getBoundingClientRect().top : 0
  const head = (box ?? document).querySelector('header')
  const top = head ? Math.max(boxTop, head.getBoundingClientRect().bottom) : boxTop
  const bar =
    parseFloat(getComputedStyle(box ?? document.documentElement).getPropertyValue(PLAYER_BAR_HEIGHT_VAR)) || 0
  return { top, height: Math.max(1, boxTop + root.height() - top - bar) }
}

/**
 * The horizontal band the text shows in, in viewport coordinates: Pages'
 * clipped box, else the window.
 *
 * Not the window in Pages: the box clips what lies off the spread, but the
 * spread before it ends only a gutter's width inside the box - which the
 * side margin can leave a few dozen pixels inside the window - so a test
 * against the window counts the last paragraph of the previous spread as
 * on screen.
 */
export function readingColumns(): { left: number; right: number } {
  const pages = document.querySelector<HTMLElement>('[data-pages]')
  if (pages) {
    const box = pages.getBoundingClientRect()
    return { left: box.left, right: box.right }
  }
  return { left: 0, right: window.innerWidth }
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

let frame: number | null = null
/** What the glide in flight moves: the window, or a stage. */
let glideRoot: ScrollRoot = WINDOW_ROOT
const spring = { position: 0, velocity: 0, target: 0, last: 0 }
/**
 * Where the glide in flight is headed, worked out again every frame - or
 * null for a fixed position. A place in the text moves while the page
 * travels to it: chapters off screen are laid out at an estimated height
 * (content-visibility) and take their real one as the page arrives, so a
 * target read once at the click left the page hundreds of pixels past the
 * chapter that was asked for.
 */
let resolve: (() => number) | null = null
/** The dip of a long jump in progress, and where it is headed. */
let dip: { animation: Animation; column: HTMLElement; to: number } | null = null
/** Called once when the current glide comes to rest. */
let settleCallback: (() => void) | null = null

function settle() {
  const done = settleCallback
  settleCallback = null
  done?.()
}

/** Whether the page is moving itself right now (a glide or a dip in flight). */
export function gliding(): boolean {
  return frame !== null || dip !== null
}

/** Stop any glide in flight - the reader has taken the page. */
export function cancelGlide() {
  if (frame !== null) {
    cancelAnimationFrame(frame)
    frame = null
  }
  spring.velocity = 0
  // A dip half-played must not finish into a jump the reader has already
  // overruled by scrolling.
  if (dip) {
    dip.animation.onfinish = null
    dip.animation.cancel()
    dip = null
  }
  resolve = null
  settleCallback = null
}

/**
 * Clamped to the page, so a target past either end settles instead of
 * straining at an edge. (A document that reports no height - a test
 * environment - is left unclamped.)
 */
function clamp(target: number, root: ScrollRoot): number {
  const height = (root.el ?? document.documentElement).scrollHeight
  const max = height > root.height() ? height - root.height() : Infinity
  return Math.min(max, Math.max(0, target))
}

function run(target: number) {
  if (frame === null) {
    spring.position = glideRoot.top()
    spring.velocity = 0
    spring.last = performance.now()
  }
  spring.target = target
  if (frame !== null) return

  const step = (now: number) => {
    // Clamped: a tab brought back from the background reports one huge
    // frame, and the spring should resume, not leap.
    const dt = Math.min(0.064, Math.max(0.001, (now - spring.last) / 1000))
    spring.last = now
    if (resolve) spring.target = clamp(resolve(), glideRoot)
    const [position, velocity] = springStep(spring.position, spring.target, spring.velocity, dt)
    spring.position = position
    spring.velocity = velocity
    const settled = Math.abs(spring.target - position) < 0.5 && Math.abs(velocity) < 8
    // Fractional positions on purpose. Rounding to whole pixels made the
    // slow tail of every move tick along one pixel at a time.
    glideRoot.scrollTo(settled ? spring.target : position)
    if (settled) {
      frame = null
      spring.velocity = 0
      settle()
    } else {
      frame = requestAnimationFrame(step)
    }
  }
  frame = requestAnimationFrame(step)
}

/**
 * Move the page to `target` (a document scroll position) the way this
 * product moves: instantly under reduced motion, by a dip-and-land for a
 * long jump, and by the spring otherwise.
 *
 * A function target is read again on every frame, for a place in the text
 * that may move while the page travels to it (see `resolve`).
 *
 * `root` is what moves: the window unless the caller is inside a stage.
 */
export function glideTo(
  target: number | (() => number),
  onSettle?: () => void,
  root: ScrollRoot = WINDOW_ROOT,
) {
  // A glide in flight on another root is abandoned, not steered: its
  // position means nothing on this one.
  if (root.el !== glideRoot.el) cancelGlide()
  glideRoot = root
  const follow = typeof target === 'function' ? target : null
  const to = clamp(follow ? follow() : (target as number), root)
  resolve = follow
  // Mid-dip, a new target only changes where the dip lands.
  if (dip) {
    dip.to = to
    if (onSettle) settleCallback = onSettle
    return
  }
  const distance = to - root.top()
  if (Math.abs(distance) < 1) {
    if (frame === null) onSettle?.()
    else if (onSettle) settleCallback = onSettle
    return
  }

  if (prefersReducedMotion()) {
    cancelGlide()
    root.scrollTo(to)
    onSettle?.()
    return
  }
  if (onSettle) settleCallback = onSettle

  const column = root.el
    ? root.el.querySelector<HTMLElement>('#reading-root')
    : document.getElementById('reading-root')
  if (
    Math.abs(distance) > root.height() * LONG_JUMP_VIEWPORTS &&
    column &&
    typeof column.animate === 'function'
  ) {
    const keep = settleCallback
    cancelGlide()
    settleCallback = keep
    resolve = follow
    const out = column.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 140,
      easing: 'cubic-bezier(0.55, 0, 1, 0.45)',
      fill: 'forwards',
    })
    dip = { animation: out, column, to }
    out.onfinish = () => {
      const landing = resolve ? clamp(resolve(), root) : (dip?.to ?? to)
      dip = null
      const from = root.top()
      root.scrollTo(landing - Math.sign(landing - from) * readingArea(root).height * 0.18)
      column.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 460,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      })
      out.cancel()
      run(landing)
    }
    return
  }
  run(to)
}

/** Where the page (or `root`) must be for `el` to sit on the reading line. */
export function readingLineTarget(
  el: Pick<Element, 'getBoundingClientRect'>,
  line = READING_LINE,
  root: ScrollRoot = WINDOW_ROOT,
): number {
  const rect = el.getBoundingClientRect()
  const area = readingArea(root)
  return root.top() + rect.top - (area.top + area.height * line)
}

/**
 * Pages view (components/reader/Pages.tsx) installs itself here while it
 * shows: then nothing scrolls, and every "take the reader to this" turns
 * to the spread holding it instead. One seam, so the contents list, a link
 * into the book, the notes index and following the narration all land the
 * same way in both views.
 */
export type Pager = {
  /** Turn to the spread holding `target` (a chapter change included). */
  reveal: (target: Element | Range, instant: boolean) => void
  /** Whether `target` is on the spread showing now. */
  shows: (target: Element | Range) => boolean
}
let pager: Pager | null = null
/** Fired on window when Pages has laid the book out and can be asked to turn. */
export const PAGER_SET = 'reader:pager-set'
export function setPager(next: Pager | null): void {
  pager = next
  if (next && typeof window !== 'undefined') window.dispatchEvent(new Event(PAGER_SET))
}
export function activePager(): Pager | null {
  return pager
}

/** Brings a Range (a word, a sentence, a mark) to the reading line, or turns to it. */
export function glideToRange(range: Range, line = READING_LINE, onSettle?: () => void) {
  if (pager) {
    pager.reveal(range, false)
    onSettle?.()
    return
  }
  let last = readingLineTarget(range, line)
  glideTo(() => (range.startContainer.isConnected ? (last = readingLineTarget(range, line)) : last), onSettle)
}

/** Bring an element to the reading line. */
export function glideToElement(el: Element, line = READING_LINE, onSettle?: () => void) {
  if (pager) {
    pager.reveal(el, false)
    onSettle?.()
    return
  }
  // An element taken out of the page mid-glide reports an empty rect, which
  // would make the target chase the scroll position; it keeps its last place.
  let last = readingLineTarget(el, line)
  glideTo(() => (el.isConnected ? (last = readingLineTarget(el, line)) : last), onSettle)
}
