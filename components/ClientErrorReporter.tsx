'use client'

import { useEffect } from 'react'
import { installClientErrorHandlers } from '@/lib/log/client'

/**
 * Mounts the browser error handlers once, for the whole app. Rendered from
 * the root layout so it covers every page, including ones that crash before
 * their own effects run.
 */
export function ClientErrorReporter() {
  useEffect(() => installClientErrorHandlers(), [])
  return null
}
