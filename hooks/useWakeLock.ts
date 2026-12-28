'use client'

import { useEffect } from 'react'
import { clientLog } from '@/lib/log/client'

/**
 * A minimal view of the Wake Lock API.
 *
 * Typed here rather than relying on lib.dom: the DOM types for wakeLock are
 * not present in every TypeScript version this project builds under, and a
 * narrow local type is honest about the two members we actually use.
 */
type WakeLockSentinelLike = { release(): Promise<void> }
type WakeLockLike = { request(type: 'screen'): Promise<WakeLockSentinelLike> }

function wakeLockApi(): WakeLockLike | null {
  const nav = globalThis.navigator as unknown as { wakeLock?: WakeLockLike } | undefined
  return nav?.wakeLock ?? null
}

/**
 * Keeps the screen awake while `active`, so a long generation run is not
 * killed by the machine going to sleep under it.
 *
 * A full book is roughly four hours of browser-side inference. Idle sleep
 * partway through does not merely pause it - the tab is suspended, the
 * WebGPU context can be lost, and the run has to be picked up again by hand.
 *
 * Deliberately a SCREEN lock, because that is the only kind browsers offer.
 * It keeps the display lit and prevents idle sleep; it does NOT survive a
 * closed lid or a sleep the OS initiates for its own reasons. Worth knowing
 * before trusting it overnight.
 *
 * Re-acquired on visibilitychange because the browser releases the lock
 * whenever the document hides - so without this it is gone the first time
 * you switch tabs, which is precisely when you have left a long run running
 * and gone to do something else.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => (active ? holdWakeLock() : undefined), [active])
}

/**
 * The same lock without React, for the run controller
 * (lib/synthesis/run-controller.ts), whose run is not tied to a component.
 * Takes the lock now and keeps re-taking it while the page is shown; the
 * returned function lets it go for good.
 */
export function holdWakeLock(): () => void {
  let sentinel: WakeLockSentinelLike | null = null
  // Guards every async path below: a hold that has been let go must
  // not install a lock nobody will release.
  let live = true

  const release = async () => {
    const held = sentinel
    sentinel = null
    if (!held) return
    try {
      await held.release()
    } catch {
      // Already released, or the document went away with it. Either way
      // there is nothing left to do and nothing worth reporting.
    }
  }

  const acquire = async () => {
    if (!live || sentinel) return
    const api = wakeLockApi()
    // Firefox and older Safari have none. The run is worse without it, not
    // broken, so this is not worth an error.
    if (!api) return
    try {
      const held = await api.request('screen')
      if (!live) {
        await held.release().catch(() => {})
        return
      }
      sentinel = held
      clientLog({ level: 'info', event: 'generation.wakelock.acquired' })
    } catch (err) {
      // Battery saver and some power policies refuse outright.
      clientLog({
        level: 'warn',
        event: 'generation.wakelock.refused',
        err: {
          name: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
        },
      })
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      void acquire()
      return
    }
    // The browser has already released the lock by getting here - that is
    // the documented lifecycle. Dropping our reference to it is what makes
    // the re-acquire above possible; holding a stale sentinel would make
    // acquire() short-circuit forever and the lock would never come back.
    // release() is still called on it, which is harmless if the browser
    // beat us to it and correct if it did not.
    void release()
  }

  void acquire()
  document.addEventListener('visibilitychange', onVisibility)

  return () => {
    live = false
    document.removeEventListener('visibilitychange', onVisibility)
    void release()
  }
}
