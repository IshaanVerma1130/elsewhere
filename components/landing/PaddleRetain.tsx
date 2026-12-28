'use client'

import { useEffect } from 'react'
import { initializePaddle } from '@paddle/paddle-js'
import type { PaddleClientConfig } from '@/lib/billing/checkout-client'

/** Pages that stay on this document when followed; everything else in the app needs the isolated headers a fresh load brings. */
const STAYS = /^\/($|read\/|#)/

/**
 * Loads Paddle.js on the home page, which Paddle's Retain (failed-payment
 * recovery) asks for: a brand page that is not the checkout or the pricing
 * page, with no redirect. Paddle.js is cross-origin without CORP, so this page
 * is served without cross-origin isolation (next.config.ts), which the reader
 * needs to narrate on several cores.
 *
 * A soft navigation from here would carry that looser document into the app
 * and leave the reader single-threaded until a reload. So a click on a link
 * into the app is made a full page load instead, which fetches the page with
 * its own headers. Links to this page's own sections and the static /read
 * pages are left alone.
 */
export function PaddleRetain({ config }: { config: PaddleClientConfig | null }) {
  useEffect(() => {
    // Retain is best-effort. initializePaddle rejects when the script cannot load (a content
    // blocker, a dropped connection), which nothing here can act on; unhandled, it reaches Sentry.
    if (config) initializePaddle({ environment: config.environment, token: config.token }).catch(() => {})
  }, [config])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target || a.hasAttribute('download')) return
      const url = new URL(a.href, location.href)
      if (url.origin !== location.origin) return
      const path = url.pathname + url.hash
      if (url.pathname === '/' || STAYS.test(path)) return
      e.preventDefault()
      e.stopPropagation()
      location.assign(url.href)
    }
    // Capture phase, so it runs before Next's own link handler.
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  return null
}
