'use client'

import { useEffect, useState } from 'react'
import { assess, measure, type Assessment, type DeviceSpecs, type ModelCost } from '@/lib/capability'

/**
 * What this device can do, asked of it each time `active` turns true.
 *
 * Asked again on every open rather than once: free space is the one
 * reading that moves, and it moves exactly while the Studio is closed (a
 * run writes into it). Null until the first answer lands, so a caller
 * renders nothing rather than a guess.
 */
export function useDeviceSpecs(
  active: boolean,
  model?: ModelCost,
): { specs: DeviceSpecs; assessment: Assessment } | null {
  const [specs, setSpecs] = useState<DeviceSpecs | null>(null)
  useEffect(() => {
    if (!active) return
    let cancelled = false
    void measure().then((specs) => {
      if (!cancelled) setSpecs(specs)
    })
    return () => {
      cancelled = true
    }
  }, [active])
  // Judged on every render rather than at measure time, so switching voice
  // re-judges at once: a Piper voice costs this device far less than Kokoro.
  return specs ? { specs, assessment: assess(specs, model) } : null
}
