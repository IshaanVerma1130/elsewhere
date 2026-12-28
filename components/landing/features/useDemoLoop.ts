'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export type DemoLoop = {
  ref: RefObject<HTMLElement | null>
  paused: boolean
  toggle(): void
  reduced: boolean
}

export type DemoStep = {
  /**
   * Does one beat of the demo. May be async; the hold starts after it settles.
   * `signal` aborts whenever the loop deactivates (off-screen, hidden tab,
   * paused, unmounted). A step must stop its own side effects - timers,
   * animations, audio - when it aborts, or they overlap the next run.
   * A step that throws is logged and skipped; the loop carries on.
   */
  run(signal: AbortSignal): void | Promise<void>
  /** How long the demo rests on this beat before the next one. */
  holdMs: number
}

/**
 * Runs a demo's steps in order, forever, but only while someone could be
 * watching: the element is at least 40% in view, the tab is visible, the
 * reader has not pressed pause, and reduced motion is off. Any of those
 * going false cancels the pending hold, so a section scrolled away mid-step
 * never fires its next step for nobody; when they all come back the loop
 * starts again from the first step.
 *
 * Under reduced motion no step ever runs (`reduced` tells the section to
 * show its still frame instead). Attach `ref` to the demo's container.
 */
export function useDemoLoop(
  steps: DemoStep[],
  opts: { gapMs?: number } = {},
): DemoLoop {
  const gapMs = opts.gapMs ?? 600
  const ref = useRef<HTMLElement>(null)
  const [inView, setInView] = useState(false)
  const [visible, setVisible] = useState(true)
  const [paused, setPaused] = useState(false)
  const [reduced, setReduced] = useState(false)

  // Callers pass a fresh array each render; the loop reads the latest one
  // without restarting.
  const stepsRef = useRef(steps)
  stepsRef.current = steps

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1]
        setInView(e.isIntersecting && e.intersectionRatio >= 0.4)
      },
      { threshold: [0, 0.4, 1] },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const sync = () => setVisible(document.visibilityState !== 'hidden')
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const active = inView && visible && !paused && !reduced

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
      })
    void (async () => {
      while (!cancelled) {
        const list = stepsRef.current
        if (list.length === 0) return
        for (const step of list) {
          if (cancelled) return
          try {
            await step.run(abort.signal)
          } catch (err) {
            if (cancelled) return
            console.error('demo step failed', err)
          }
          if (cancelled) return
          await wait(step.holdMs)
        }
        if (cancelled) return
        await wait(gapMs)
      }
    })()
    return () => {
      cancelled = true
      abort.abort()
      clearTimeout(timer)
    }
  }, [active, gapMs])

  const toggle = useCallback(() => setPaused((p) => !p), [])

  return { ref, paused, toggle, reduced }
}
