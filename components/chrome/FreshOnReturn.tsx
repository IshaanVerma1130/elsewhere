'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createFreshness } from '@/lib/nav/freshness'

const freshness = createFreshness()

/** Requests that change nothing a page shows: the client's own logging. */
const IGNORED = ['/api/logs']

/** A same-origin write to the app's API: anything else changes nothing a page shows. */
function isWrite(input: RequestInfo | URL, init?: RequestInit): boolean {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (method === 'GET' || method === 'HEAD') return false
  const raw = input instanceof Request ? input.url : String(input)
  const url = new URL(raw, window.location.href)
  return url.origin === window.location.origin && url.pathname.startsWith('/api/') && !IGNORED.some((p) => url.pathname.startsWith(p))
}

/**
 * Keeps pages restored by Back and Forward current (see lib/nav/freshness).
 * Every write the app sends goes through fetch, so that is where a change
 * is noticed - one place, rather than a call at each of the two dozen
 * sites that add a book, delete audio, save a position or a mark.
 */
export function FreshOnReturn() {
  const router = useRouter()
  const path = usePathname()

  useEffect(() => {
    const original = window.fetch
    const watched: typeof window.fetch = (input, init) => {
      try {
        if (isWrite(input, init)) freshness.changed()
      } catch {
        // An unparseable URL is fetch's to reject, not ours.
      }
      return original(input, init)
    }
    window.fetch = watched
    return () => {
      if (window.fetch === watched) window.fetch = original
    }
  }, [])

  useEffect(() => {
    const onPop = () => {
      const restored = window.location.pathname
      if (!freshness.restoredNeedsRefresh(restored)) return
      // After Next's own popstate handler has restored the cached page:
      // this listener is registered first (a child's effect runs before
      // the router's), and refreshing before the restore would refresh
      // the page being left.
      setTimeout(() => router.refresh(), 0)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [router])

  // A page reached any other way was fetched for this visit.
  useEffect(() => {
    if (path) freshness.shown(path)
  }, [path])

  return null
}
