'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { formatBytes } from '@/lib/storage/format'
import type { AccountUsage } from '@/lib/billing/usage'
import { formatUtcDate } from '@/lib/billing/format-date'
import type { Translator } from '@/i18n/types'

/** The plan limit that stopped someone: three the server names in a 429, and cloud audio's 409. */
export type LimitSheetReason = 'books' | 'hours' | 'cloud'

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const LINK = `text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${FOCUS}`

/** "20 hours", or minutes when a lowered allowance is under an hour. */
function narrationAllowance(ms: number, t: Translator): string {
  if (ms >= 3_600_000) {
    const hours = Math.round((ms / 3_600_000) * 10) / 10
    return t('allowanceHours', { hours })
  }
  const minutes = Math.max(1, Math.round(ms / 60_000))
  return t('allowanceMinutes', { minutes })
}

/**
 * What stopped someone, the free way forward, and - only when Member can
 * actually be bought - the offer.
 *
 * The one Sheet, with the account's own figures from /api/account/usage when
 * it opens. The offer waits for that answer: billing off, a failed fetch and
 * a Member who hit a limit all leave it out, because a price and a button for
 * a plan that cannot be bought (or is already held) is a promise the app
 * cannot keep. What stopped them and the free way forward are there from the
 * first paint, without figures: Free's numbers are quoted only once the usage
 * has loaded for a Free account, so a lowered limit or a Member is never told
 * a number that is not theirs.
 *
 * Opened by the upload (books), the narration run (hours), the
 * cloud reservation (cloud) and the Store's add. Callers keep it mounted and
 * pass `reason={null}` / `open={false}` to close it, never unmount it open:
 * an unmounted open <dialog> skips close(), and focus would not go back to
 * what opened it. The last reason is remembered so the words do not blank
 * while it closes. It states and offers; it never blocks anything the
 * reader could still do.
 */
export function LimitSheet({
  reason,
  open,
  onClose,
}: {
  reason: LimitSheetReason | null
  open: boolean
  onClose: () => void
}) {
  const t = useTranslations('billing.limit')
  const locale = useLocale()
  const resetDate = (iso: string) => formatUtcDate(iso, locale, { day: 'numeric', month: 'long' })
  const [usage, setUsage] = useState<AccountUsage | null>(null)
  const last = useRef<LimitSheetReason>('books')
  if (reason) last.current = reason
  const shown = reason ?? last.current

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    setUsage(null)
    fetch('/api/account/usage', { cache: 'no-store', signal: abort.signal })
      .then((res) => (res.ok ? (res.json() as Promise<AccountUsage>) : null))
      .then((body) => {
        if (!abort.signal.aborted) setUsage(body)
      })
      .catch(() => {})
    return () => abort.abort()
  }, [open])

  // Free's own figures, only once the usage says this is a Free account.
  const free = usage?.plan === 'free' ? usage : null

  const stopped = {
    books: free?.books.limit ? t('stopped.books', { count: free.books.limit }) : t('stopped.booksFull'),
    hours: free?.narration.limitMs
      ? t('stopped.hours', { allowance: narrationAllowance(free.narration.limitMs, t) })
      : t('stopped.hoursUsed'),
    cloud: free ? t('stopped.cloud', { quota: formatBytes(free.cloud.quotaBytes) }) : t('stopped.cloudFull'),
  }[shown]

  const forward = {
    books: <>{t('forward.books')}</>,
    hours: (
      <>
        {usage ? t('forward.hours', { date: resetDate(usage.narration.resetsAt) }) : t('forward.hoursFirst')}
      </>
    ),
    cloud: (
      <>
        {/* Straight to the cloud storage section, where the books and their sizes are. */}
        {t.rich('forward.cloud', {
          link: (c) => (
            <Link href="/account#cloud-storage" onClick={onClose} className={LINK}>
              {c}
            </Link>
          ),
        })}
      </>
    ),
  }[shown]

  const offer = usage?.billingConfigured === true && usage.plan !== 'member'

  return (
    <Sheet open={open} onClose={onClose} title={t('title')}>
      <div className="space-y-3 font-text text-[0.9375rem] leading-relaxed text-ink">
        <p className="font-semibold">{stopped}</p>
        <p className="text-ink-soft">{forward}</p>
      </div>
      {offer ? (
        <div className="mt-6 border-t border-rule pt-4">
          <p className="font-text text-[0.9375rem] leading-relaxed text-ink-soft">
            {shown === 'cloud' ? t('offer.cloud') : t('offer.unlimited')}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {/* A plain anchor, not Link: /pricing is served without cross-origin
                isolation so Paddle.js can load, and a soft navigation keeps the
                isolated headers of the page it left, which blocks it. */}
            <a
              href="/pricing"
              className={`press inline-flex h-11 items-center rounded-control bg-ink px-5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 ${FOCUS}`}
            >
              {t('offer.become')}
            </a>
            <button
              type="button"
              onClick={onClose}
              className={`press inline-flex h-11 items-center rounded-control border border-rule-strong px-5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk ${FOCUS}`}
            >
              {t('offer.notNow')}
            </button>
          </div>
        </div>
      ) : null}
    </Sheet>
  )
}
