'use client'

import { useLayoutEffect, useRef, useState } from 'react'

/** Where an element goes when it leaves: back toward whatever opened it. */
export type ExitDirection = 'up' | 'down' | 'fade'

const TRAVEL: Record<ExitDirection, string> = {
  up: 'translateY(-4px) scale(0.98)',
  down: 'translateY(6px) scale(0.98)',
  fade: 'none',
}

function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Keeps something on screen long enough to leave.
 *
 * Menus, popovers and pills used to arrive with motion and vanish in a
 * frame, which reads as a glitch: the eye sees half a gesture. This holds
 * the element mounted, marks it inert so nothing inside it can be reached
 * while it goes, plays a short exit with the Web Animations API, and only
 * then lets it unmount.
 *
 * Where there is no Web Animations API there is nothing to wait for, and it
 * unmounts at once - which is also exactly the old behaviour every DOM test
 * was written against.
 */
export function usePresence<T extends HTMLElement>(
  open: boolean,
  { direction = 'up', duration = 150 }: { direction?: ExitDirection; duration?: number } = {},
) {
  const ref = useRef<T | null>(null)
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)

  useLayoutEffect(() => {
    if (open || !mounted) return
    const el = ref.current
    if (!el || typeof el.animate !== 'function') {
      setMounted(false)
      return
    }
    el.setAttribute('inert', '')
    const exit = el.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: reduced() ? 'none' : TRAVEL[direction] },
      ],
      { duration, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' },
    )
    exit.onfinish = () => setMounted(false)
    return () => {
      exit.onfinish = null
      exit.cancel()
      el.removeAttribute('inert')
    }
  }, [open, mounted, direction, duration])

  return { mounted: open || mounted, leaving: !open && mounted, ref }
}
