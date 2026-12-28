'use client'

import Link from 'next/link'
import { Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, type ReactNode, type RefObject } from 'react'
import { isTrusted } from './visitorEvent'
import { useDemoLoop, type DemoLoop, type DemoStep } from './useDemoLoop'

/**
 * One feature on the landing page: a plain, keyword-first h2, a line or
 * two of copy, and a short demo of the app's real components on a loop.
 * Text and demo sit side by side on desktop (`flip` swaps the sides so a
 * run of sections can alternate) and stack on phones. Nothing here pins or
 * holds scroll: the demo is just a box in the flow of the page.
 *
 * The demo is taken as given - this component never wraps it in a
 * ReaderStage; a demo that needs one renders its own.
 *
 * `demo` is either a node (a demo that does not loop) or a render prop that
 * receives the section's loop: `demo={(loop) => <MyDemo {...loop} />}`. The
 * section owns the loop (visibility, pause, reduced motion) because it owns
 * the pause button and the container `ref`; the demo only reads it. A
 * render prop keeps that to one plain function, where a context would add
 * a provider and a hook for what is a single parent-to-child handoff.
 * `steps` are the loop's beats (see useDemoLoop); omit it for a static demo.
 *
 * Under reduced motion no step runs and `still` is shown in the demo's
 * place (the demo itself when no still is given). The pause control is a
 * real toggle button on a row above the demo, never over it (WCAG
 * 2.2.2). Its visible text is always "Pause demo", which is also its
 * accessible name (WCAG 2.5.3), and aria-pressed means paused. It is hidden when there is nothing moving to
 * pause.
 *
 * A visitor pressing or focusing inside the demo pauses it, the same as the
 * button, so their clicks never collide with the loop's scripted ones. Only
 * trusted events count: the loop's own `.click()` and `focus()` are not.
 */
export function FeatureSection({
  id,
  title,
  lines,
  demo,
  steps = [],
  still,
  cta,
  flip,
}: {
  id: string
  title: string
  lines: ReactNode
  demo: ReactNode | ((loop: DemoLoop) => ReactNode)
  steps?: DemoStep[]
  still?: ReactNode
  cta?: boolean
  flip?: boolean
}) {
  const t = useTranslations('landing')
  const loop = useDemoLoop(steps)
  const body = typeof demo === 'function' ? demo(loop) : demo
  const { ref, toggle, paused } = loop
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onVisitor = (e: Event) => {
      if (paused || !isTrusted(e)) return
      if (!(e.target instanceof Element) || !el.contains(e.target)) return
      // The pause button lives in the container; its own press toggles.
      if (e.target.closest('[data-demo-control]')) return
      toggle()
    }
    el.addEventListener('pointerdown', onVisitor)
    el.addEventListener('focusin', onVisitor)
    return () => {
      el.removeEventListener('pointerdown', onVisitor)
      el.removeEventListener('focusin', onVisitor)
    }
  }, [ref, toggle, paused])
  const shown = loop.reduced ? (still ?? body) : body

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-14 border-t border-rule bg-ground py-16 sm:py-24">
      {/* Explicit minmax(0, 1fr) columns, and min-w-0 on both sides: an
          implicit grid column is `auto`, which grows to the demo's
          min-content, and a reader page's min-content (a table, a formula,
          a long word in large type) is wider than a phone. The stages ran
          to 534-548px at a 500px window and the page scrolled sideways.
          The stage's paint containment clips whatever still cannot wrap. */}
      <div
        className={`mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-2 lg:gap-16 ${
          flip ? 'lg:[&>*:first-child]:order-2' : ''
        }`}
      >
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {title}
          </h2>
          <div className="mt-4 text-[17px] leading-relaxed text-ink-soft">{lines}</div>
          {cta && (
            <div className="mt-8">
              <Link
                href="/signin"
                className="inline-flex items-center gap-2 rounded-sm bg-ink px-8 py-3.5 font-band text-base font-semibold text-ground shadow-sm transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                {t('features.start')}
              </Link>
            </div>
          )}
        </div>
        <div ref={loop.ref as RefObject<HTMLDivElement | null>} className="relative min-w-0">
          {/* In the flow, on a row of its own above the demo: placed
              absolutely in the corner it covered the demo's own top-right
              (EveryFormat's "Opens" row). */}
          {!loop.reduced && steps.length > 0 && (
            <div className="mb-2 flex justify-end">
              <PauseButton paused={loop.paused} onToggle={loop.toggle} />
            </div>
          )}
          {shown}
        </div>
      </div>
    </section>
  )
}

function PauseButton({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  const t = useTranslations('landing')
  return (
    <button
      type="button"
      data-demo-control
      aria-pressed={paused}
      onClick={onToggle}
      className="inline-flex items-center gap-1.5 rounded-sm border border-rule bg-ground px-2.5 py-1.5 font-band text-xs font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
    >
      {paused ? <Play aria-hidden className="h-3.5 w-3.5" /> : <Pause aria-hidden className="h-3.5 w-3.5" />}
      {t('heroStage.pause')}
    </button>
  )
}
