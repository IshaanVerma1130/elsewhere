'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { signInHref } from '@/lib/nav/sign-in'

const FAST_MS = 2_000
const SLOW_AFTER_MS = 60_000
const SLOW_MS = 10_000

type State = 'waiting' | 'slow' | 'member' | 'signed-out'

/**
 * Says what the server says, never what the client expects. Membership is
 * granted by Paddle's webhook, which can lag the redirect, so this asks
 * /api/account/usage until the plan reads member and only then claims it.
 * After a minute it stops promising "usually within a minute" and says it is
 * still confirming, and slows down rather than giving up: a late webhook
 * should still flip the page without a reload. Nothing here says the payment
 * happened until the server has confirmed it, because the redirect alone
 * proves nothing.
 */
export function WelcomeStatus() {
  const t = useTranslations('billing')
  const [state, setState] = useState<State>('waiting')

  useEffect(() => {
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    async function poll() {
      try {
        const res = await fetch('/api/account/usage', { cache: 'no-store' })
        if (res.status === 401) {
          // The session ended; nothing will change by asking again.
          if (!stopped) setState('signed-out')
          return
        }
        const body = res.ok ? await res.json() : null
        if (stopped) return
        if (body?.plan === 'member') {
          setState('member')
          return
        }
      } catch {
        // A dropped request is the same as "not yet": ask again.
      }
      if (stopped) return
      const slow = Date.now() - started >= SLOW_AFTER_MS
      if (slow) setState('slow')
      timer = setTimeout(poll, slow ? SLOW_MS : FAST_MS)
    }

    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  if (state === 'signed-out') {
    return (
      <p role="status" className="mt-3 text-[17px] leading-relaxed text-ink-soft">
        {t.rich('welcome.signedOut', {
          link: (c) => (
            <Link href={signInHref('/welcome')} className="underline underline-offset-2 hover:text-ink">
              {c}
            </Link>
          ),
        })}
      </p>
    )
  }

  return (
    <p role="status" className="mt-3 text-[17px] leading-relaxed text-ink-soft">
      {state === 'member' ? (
        t.rich('welcome.member', {
          link: (c) => (
            <Link href="/account" className="underline underline-offset-2 hover:text-ink">
              {c}
            </Link>
          ),
        })
      ) : state === 'slow'
          ? t('welcome.slow')
          : t('welcome.waiting')}
    </p>
  )
}
