'use client'

import { useEffect } from 'react'

/**
 * Marks the page as script-driven (so [data-rise] starts hidden) and adds
 * `.in` to each [data-rise] element as it enters the viewport. Without
 * script, or with reduced motion, everything simply shows.
 */
export function Reveal({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId)
    if (!root) return
    root.classList.add('js-on')
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('in')
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.08 },
    )
    root.querySelectorAll('[data-rise]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [rootId])
  return null
}
