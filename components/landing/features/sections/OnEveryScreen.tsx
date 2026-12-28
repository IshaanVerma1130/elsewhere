'use client'

import Link from 'next/link'
import { Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { EmbedMessage } from '@/components/sample/EmbeddedSample'

/** The viewports the two frames lay the reader out at, in CSS px. */
const PHONE = { width: 390, height: 844 }
/** Wide enough that Pages sets a spread (it needs md, 768px, and room for two columns). */
const LAPTOP = { width: 1280, height: 800 }

/** How far ahead of the section the frames start loading. */
const AHEAD = '300px 0px'
/** How much of the phone must be on screen before it reads. */
const IN_VIEW_RATIO = 0.3

/**
 * "On every screen": the sample on a phone and on a laptop, each the real
 * `/try` in an iframe (`?embed=1`, see EmbeddedSample), laid out at a true
 * viewport and scaled down to fit.
 *
 * Frames rather than two more readers on this page: the hero is the page's
 * one live reader, and the player store, the narration follow and Pages'
 * lock on the document's scrolling are all document-wide. In a frame each
 * runs in a document of its own and cannot reach the landing page or the
 * hero.
 *
 * Pictures of the app, not places to use it: the frames take no pointer and
 * no focus, and are hidden from assistive tech, which reads the captions
 * instead; a click on one cannot start a second, audible narration. The
 * link under them goes to `/try` itself.
 *
 * Neither loads with the page: both mount once the section is within AHEAD
 * of the screen. Only the phone moves, silently, as the hero does; it is
 * paused when it leaves the screen and by "Pause demo", by a message to the
 * frame. Under reduced motion it is never started, and both stand still.
 */
export function OnEveryScreen() {
  const t = useTranslations('landing')
  const section = useRef<HTMLElement | null>(null)
  const phone = useRef<HTMLIFrameElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const [reduced, setReduced] = useState(false)
  const [held, setHeld] = useState(false)
  const inView = useRef(false)

  useEffect(() => {
    const el = section.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    setReduced(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setMounted(true)
        observer.disconnect()
      },
      { rootMargin: AHEAD },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const tell = (play: boolean) => post(phone, play)

  // Reads while on screen, stops off it, and stays stopped once paused.
  useEffect(() => {
    const el = phone.current
    if (!mounted || reduced || !el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView.current = entry.isIntersecting && entry.intersectionRatio >= IN_VIEW_RATIO
        if (!held) post(phone, inView.current)
      },
      { threshold: [0, IN_VIEW_RATIO, 1] },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [mounted, reduced, held])

  const toggle = () => {
    setHeld(!held)
    tell(held && inView.current)
  }

  const phoneSrc = `/try?embed=1&view=scroll&theme=light${reduced ? '' : '&autoplay=muted'}`

  return (
    <section
      ref={section}
      id="on-every-screen"
      aria-labelledby="on-every-screen-title"
      className="scroll-mt-14 border-t border-rule bg-ground py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <h2 id="on-every-screen-title" className="font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          {t('features.onEveryScreen.title')}
        </h2>
        <div className="mt-4 max-w-[62ch] text-[17px] leading-relaxed text-ink-soft">
          <p>
            {t('features.onEveryScreen.line')}
          </p>
        </div>

        <div className="mt-12 flex flex-col items-center gap-10 lg:flex-row lg:items-end lg:justify-center lg:gap-16">
          <Screen
            className="w-full max-w-3xl lg:flex-1"
            viewport={LAPTOP}
            src={mounted ? '/try?embed=1&view=pages&theme=warm' : null}
            title={t('features.onEveryScreen.laptopTitle')}
            caption={t('features.onEveryScreen.laptopCaption')}
          />
          <Screen
            className="w-[220px] shrink-0 sm:w-[240px]"
            viewport={PHONE}
            src={mounted ? phoneSrc : null}
            frame={phone}
            onLoad={() => {
              // A message sent before the frame was listening is lost: say again.
              if (!reduced && !held && !inView.current) tell(false)
            }}
            title={t('features.onEveryScreen.phoneTitle')}
            caption={t('features.onEveryScreen.phoneCaption')}
            control={
              mounted && !reduced ? (
                <button
                  type="button"
                  aria-pressed={held}
                  onClick={toggle}
                  className="press inline-flex items-center gap-1.5 rounded-control border border-rule bg-ground px-2.5 py-1.5 font-band text-xs font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                >
                  {held ? <Play aria-hidden className="h-3.5 w-3.5" /> : <Pause aria-hidden className="h-3.5 w-3.5" />}
                  {t('heroStage.pause')}
                </button>
              ) : null
            }
          />
        </div>

        <p className="mt-10 text-center">
          <Link
            href="/try"
            className="font-band text-base font-semibold text-reading underline underline-offset-4 hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {t('features.onEveryScreen.try')}
          </Link>
        </p>
      </div>
    </section>
  )
}

/** Asks the framed reader to read (silently) or stop. Same origin only. */
function post(frame: RefObject<HTMLIFrameElement | null>, play: boolean) {
  const message: EmbedMessage = { type: 'try-embed', play }
  frame.current?.contentWindow?.postMessage(message, window.location.origin)
}

/**
 * One device: a plain bordered box holding a frame laid out at `viewport`
 * and scaled to the box's width. The frame sits absolutely inside a clipped
 * box of the scaled size, so its full-size layout box never widens the page.
 */
function Screen({
  className,
  viewport,
  src,
  frame,
  onLoad,
  title,
  caption,
  control,
}: {
  className: string
  viewport: { width: number; height: number }
  /** Null until the section is near the screen. */
  src: string | null
  frame?: RefObject<HTMLIFrameElement | null>
  onLoad?: () => void
  title: string
  caption: string
  control?: ReactNode
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState(0)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => setScale(el.clientWidth / viewport.width)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [viewport.width])

  return (
    <figure className={className}>
      <div className="rounded-float border border-rule bg-ground-sunk p-2">
        <div
          ref={box}
          className="relative w-full overflow-hidden border border-rule bg-ground"
          style={{ aspectRatio: `${viewport.width} / ${viewport.height}` }}
        >
          {src && scale > 0 ? (
            <iframe
              ref={frame}
              src={src}
              title={title}
              loading="lazy"
              tabIndex={-1}
              aria-hidden
              onLoad={onLoad}
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
              style={{ width: viewport.width, height: viewport.height, transform: `scale(${scale})` }}
            />
          ) : null}
        </div>
      </div>
      <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-2 font-text text-[0.875rem] text-ink-soft">
        <span>{caption}</span>
        {control}
      </figcaption>
    </figure>
  )
}
