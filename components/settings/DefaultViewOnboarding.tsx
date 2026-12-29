'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { ReaderView } from '@/stores/readerViewStore'
import { legacyView, saveDefaultView, ViewChoice } from './DefaultView'

/**
 * First sign-in: how should books open? Asked once per account, before the
 * library tour (which waits for the answer), and changeable in Settings.
 * It has to be answered - there is nothing to dismiss to - so Esc does not
 * close it either.
 */
export function DefaultViewOnboarding({ onAnswered }: { onAnswered: () => void }) {
  const t = useTranslations('settings')
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [view, setView] = useState<ReaderView>('pages')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    // A reader from before this asked already chose, in this browser.
    const before = legacyView()
    if (before) setView(before)
    if (!ref.current?.open) ref.current?.showModal()
  }, [])

  async function confirm() {
    setBusy(true)
    setFailed(false)
    const ok = await saveDefaultView(view)
    setBusy(false)
    if (!ok) return setFailed(true)
    ref.current?.close()
    onAnswered()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => e.preventDefault()}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-float border border-rule bg-ground p-5 text-ink shadow-float backdrop:bg-black/40"
    >
      <h2 id={titleId} className="font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em]">
        {t('onboarding.title')}
      </h2>
      <p className="mb-4 mt-1.5 font-text text-[0.9375rem] leading-relaxed text-ink-soft">
        {t('onboarding.intro')}
      </p>
      <ViewChoice name="onboarding-view" value={view} onChange={setView} />
      <p className="mt-3 font-text text-xs leading-snug text-ink-faint md:hidden">
        {t('onboarding.phoneNote')}
      </p>
      {failed ? (
        <p role="alert" className="mt-3 font-text text-xs text-ink-soft">
          {t('onboarding.failed')}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={confirm}
        className="press mt-5 h-10 w-full rounded-control bg-ink font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        {t('onboarding.continue')}
      </button>
    </dialog>
  )
}
