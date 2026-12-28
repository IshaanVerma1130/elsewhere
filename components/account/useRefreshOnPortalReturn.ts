'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { takePortalOpened } from '@/lib/billing/portal-client'

/**
 * Looks at the billing state again when the member comes back from Paddle's
 * portal tab. Paddle tells us about a cancel or a new card by webhook, which
 * can land a moment after they switch back, so it asks twice.
 */
export function useRefreshOnPortalReturn() {
  const router = useRouter()
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined
    const back = () => {
      if (document.visibilityState === 'hidden' || !takePortalOpened()) return
      router.refresh()
      later = setTimeout(() => router.refresh(), 4000)
    }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
      clearTimeout(later)
    }
  }, [router])
}
