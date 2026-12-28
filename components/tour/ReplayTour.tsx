'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { RotateCcw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { forgetToursHere } from '@/lib/tour/seen'

/** Clears both tours for this account, then starts the library's again. */
export function ReplayTour() {
  const t = useTranslations('misc')
  const router = useRouter()
  const [failed, setFailed] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          setFailed(false)
          const res = await fetch('/api/settings/tour', { method: 'DELETE' }).catch(() => null)
          if (res?.ok) {
            forgetToursHere()
            router.push('/library')
          } else setFailed(true)
        }}
        className="press inline-flex h-9 items-center gap-2 rounded-control border border-rule px-3.5 font-text text-[0.9375rem] text-ink hover:border-rule-strong hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        <RotateCcw aria-hidden className="h-4 w-4" />
        {t('tour.replay')}
      </button>
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-ink-soft">
          {t('tour.unreachable')}
        </p>
      ) : null}
    </div>
  )
}
