'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { clientLog, flushClientLogs } from '@/lib/log/client'
import { Fallback, FALLBACK_PRIMARY, FALLBACK_SECONDARY } from '@/components/chrome/Fallback'

// Set when this tab has reloaded for a stale build, so a build that keeps
// failing is shown once instead of reloading for ever.
const RELOADED_KEY = 'stale-build-reloaded-at'
const RELOAD_COOLDOWN_MS = 60_000

/**
 * A tab opened before a deploy still holds the old build's Server Action
 * ids; the new build does not know them and answers 404, which Next throws
 * as UnrecognizedActionError. Pressing sign-in or sign-out from such a tab
 * showed "This page didn't load", and "Try again" cannot help: it re-renders
 * the same stale page. Only a reload fetches the new build.
 */
function reloadForStaleBuild(error: Error): boolean {
  if (error.name !== 'UnrecognizedActionError') return false
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY))
    if (last && Date.now() - last < RELOAD_COOLDOWN_MS) return false
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
  } catch {
    // No sessionStorage (blocked, private window): reloading without the
    // guard could loop, so show the fallback instead.
    return false
  }
  clientLog({ level: 'warn', event: 'app.client.stale_build_reload', msg: error.message })
  flushClientLogs()
  window.location.reload()
  return true
}

/**
 * Route-segment error boundary. Before this file existed the app had NO
 * React error boundary anywhere: a render error was a white screen with
 * nothing recorded, anywhere.
 *
 * Next.js mounts this automatically around the segment it sits in and
 * passes the thrown error plus a `reset()` that re-renders the segment,
 * which is the built-in recovery path — no extra state of our own needed.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = useTranslations('misc')
  // True from the first render for a stale-build error, so the "didn't load"
  // page never flashes before the reload; false again if no reload happens.
  const [reloading, setReloading] = useState(error.name === 'UnrecognizedActionError')

  useEffect(() => {
    if (reloadForStaleBuild(error)) return
    setReloading(false)
    clientLog({
      level: 'error',
      event: 'app.react.error',
      msg: error.message,
      err: { name: error.name, message: error.message, stack: error.stack },
      digest: error.digest,
    })
    // error.reset excluded on purpose: this must report once per thrown
    // error, not once per render of this boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

  if (reloading) return null

  return (
    <Fallback
      word="Something went wrong"
      tone="failed"
      title={t('error.title')}
      actions={
        <>
          <button type="button" onClick={() => reset()} className={FALLBACK_PRIMARY}>
            {t('error.retry')}
          </button>
          <Link href="/library" className={FALLBACK_SECONDARY}>
            {t('error.back')}
          </Link>
        </>
      }
    >
      {/* The reader's place and their audio are safe - that is the thing a
          reader fears losing here, so it is said first. The raw message is
          kept for whoever reports it, not led with. */}
      <p>{t('error.safe')}</p>
      {error.digest ? (
        <p className="mt-3 font-code text-xs text-ink-faint">{t('error.reference', { digest: error.digest })}</p>
      ) : null}
    </Fallback>
  )
}
