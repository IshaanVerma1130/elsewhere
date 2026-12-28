'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { visit } from '@/lib/nav/trail'

/**
 * Records each page this tab shows, for the running head's Back.
 *
 * Not from inside a frame: sessionStorage is the tab's, shared with any
 * same-origin iframe, so the landing's framed `/try` (On every screen)
 * would write itself into the trail and become the Back of whatever page
 * the visitor went to next.
 */
export function NavTrail() {
  const path = usePathname()
  useEffect(() => {
    if (path && window.self === window.top) visit(path)
  }, [path])
  return null
}
