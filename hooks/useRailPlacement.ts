'use client'

import { useEffect, useState } from 'react'
import { railPlacement, type RailPlacement } from '@/lib/reader/rail-placement'

/**
 * The rail's place beside the text column, re-measured whenever the column
 * or the window changes size. Null while there is no room for it.
 *
 * Only a real change of place is set as state, so a resize that moves
 * nothing does not re-render the reader, and one that moves the rail only
 * restyles it - the rail's presence is keyed on whether it fits at all,
 * so its entrance does not replay on every resize.
 */
export function useRailPlacement(root: { current: HTMLElement | null }): RailPlacement | null {
  const [placement, setPlacement] = useState<RailPlacement | null>(null)

  useEffect(() => {
    const el = root.current
    if (!el) return
    // The article carries the measure (max 68ch); the wrapper around it is
    // as wide as the grid column, which is wider.
    const column = el.querySelector('article') ?? el
    let frame: number | null = null
    const measure = () => {
      frame = null
      // clientWidth, not innerWidth: the rail is placed against the page,
      // and innerWidth counts a vertical scrollbar the page cannot use.
      const rect = column.getBoundingClientRect()
      const next = railPlacement(document.documentElement.clientWidth, rect.right, rect.top)
      // Scrolling moves only `top`, and only near the top of the page: past
      // it the clamp holds 128 and this returns the same object, so the
      // scroll listener costs a measurement, not a render.
      setPlacement((prev) =>
        prev?.left === next?.left && prev?.width === next?.width && prev?.top === next?.top ? prev : next,
      )
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure)
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    ro?.observe(column)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, { passive: true })
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [root])

  return placement
}

/**
 * Whether a modal dialog is open anywhere on the page. The Audio Studio
 * sheet slides in over the right-hand side, exactly where the rail sits;
 * showing through beside it, the rail read as part of the sheet.
 */
export function useModalOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const read = () => setOpen(document.querySelector('dialog[open]') !== null)
    read()
    const mo = new MutationObserver(read)
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => mo.disconnect()
  }, [])
  return open
}
