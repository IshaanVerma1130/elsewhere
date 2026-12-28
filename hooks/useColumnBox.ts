'use client'

import { useEffect } from 'react'

/**
 * Publishes where the reading column is - its left edge and width, in px -
 * as `--col-left` and `--col-width` on the root element, so the reader's
 * chrome is laid on the column's edges (the spread's, in Pages) rather
 * than the window's: at 4K the controls sit beside the text, as they do on
 * a phone. Read from the article itself, so it follows the Margins setting,
 * the type size and the view without knowing about any of them.
 */
export function useColumnBox(): void {
  useEffect(() => {
    const root = document.documentElement
    let frame: number | null = null
    let article: Element | null = null
    const measure = () => {
      frame = null
      article = document.querySelector('[data-reading-article]')
      if (!article) return
      const box = article.getBoundingClientRect()
      root.style.setProperty('--col-left', `${Math.round(box.left)}px`)
      root.style.setProperty('--col-width', `${Math.round(box.width)}px`)
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    if (article) observer?.observe(article)
    window.addEventListener('resize', schedule)
    // Entering or leaving Pages moves the column without resizing it.
    const views = new MutationObserver(schedule)
    views.observe(root, { attributes: true, attributeFilter: ['data-reader-view'] })
    return () => {
      observer?.disconnect()
      views.disconnect()
      window.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
      root.style.removeProperty('--col-left')
      root.style.removeProperty('--col-width')
    }
  }, [])
}
