'use client'

import { useEffect, useRef } from 'react'

const BLOBS = [
  { c: '#d9b867', x0: '-12vmax', y0: '-18vmax', dx: '58vmax', dy: '70vmax', ph: '0deg' },
  { c: '#d8828a', x0: '62vw', y0: '-8vmax', dx: '-46vmax', dy: '78vmax', ph: '90deg' },
  { c: '#79c2c8', x0: '-22vmax', y0: '36vh', dx: '64vmax', dy: '34vmax', ph: '200deg' },
  { c: '#a8a4e6', x0: '56vw', y0: '52vh', dx: '-52vmax', dy: '-26vmax', ph: '290deg' },
] as const

/*
 * The light behind the page: four soft glows in different colours, fixed to
 * the window so no section's edge can cut one off. They drift and swell with
 * scroll progress, which is eased toward its target every frame and written
 * to one custom property on this element only, so nothing else is restyled
 * by it. Reduced motion gets one still arrangement.
 */
export function Ambient() {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = root.current
    if (!node) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.style.setProperty('--sp', '0.3')
      return
    }
    let current = 0
    let target = 0
    let raf = 0
    const read = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      target = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0
      if (!raf) raf = requestAnimationFrame(step)
    }
    const step = () => {
      current += (target - current) * 0.08
      node.style.setProperty('--sp', current.toFixed(4))
      raf = Math.abs(target - current) > 0.0005 ? requestAnimationFrame(step) : 0
    }
    read()
    window.addEventListener('scroll', read, { passive: true })
    window.addEventListener('resize', read)
    return () => {
      window.removeEventListener('scroll', read)
      window.removeEventListener('resize', read)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <div ref={root} className="amb" aria-hidden="true">
      {BLOBS.map((b) => (
        <i key={b.c} style={{ '--c': b.c, '--x0': b.x0, '--y0': b.y0, '--dx': b.dx, '--dy': b.dy, '--ph': b.ph } as React.CSSProperties} />
      ))}
    </div>
  )
}
