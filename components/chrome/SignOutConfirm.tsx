'use client'

import { useId, useRef, useState } from 'react'
import { LogOut } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRunStore } from '@/stores/runStore'
import * as runController from '@/lib/synthesis/run-controller'
import { uploadQueue } from '@/lib/audio/queue-signal'
import { MENU_ROW } from './menu-row'
import { BRAND } from '@/lib/brand'

export type SignOutVariant = 'head' | 'labelled' | 'row'

const TRIGGER: Record<SignOutVariant, string> = {
  head: 'press inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 font-text text-[0.8125rem] font-medium text-ink-soft hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]',
  labelled:
    'press inline-flex h-9 items-center gap-2 rounded-control border border-rule-strong px-3.5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk',
  row: MENU_ROW,
}

/**
 * How long sign-out waits for the upload queue before going anyway. Long
 * enough for the one settle a stopped run triggers, short enough that an
 * outbox stuck behind a dead connection cannot hold the way out hostage -
 * whatever is left resumes on this device's next sign-in (the queue seeds
 * its settles from the server's view of this device's reservations).
 */
const QUEUE_WAIT_MS = 8000

const BUTTON =
  'press inline-flex h-8 items-center rounded-control px-3.5 font-text text-[0.875rem] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Asks before ending the session, and ends a live generation first.
 *
 * The form and its server action stay the way out (see SignOutButton for
 * why); this only puts a question in front of the submit. Confirming calls
 * `requestSubmit()` on that form rather than posting by hand, so the action
 * is the same one it always was.
 *
 * A generation run outlives the page that started it (the run controller
 * owns it), but not the session: signing out would leave it generating for
 * nobody, its uploads answered 401, its heartbeat and reservation to be
 * tidied by the next visit. So when a run is live - on any page - the
 * confirmation says so, and confirming stops it and waits for it to end
 * before submitting.
 */
export function SignOutConfirm({
  action,
  variant,
}: {
  action: () => Promise<void>
  variant: SignOutVariant
}) {
  const t = useTranslations('chrome')
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const titleId = useId()
  const running = useRunStore((s) => s.phase !== 'idle')
  const [busy, setBusy] = useState<'stopping' | 'signing' | null>(null)

  async function confirm() {
    if (busy) return
    if (running) {
      setBusy('stopping')
      await runController.stopAndWait()
    }
    setBusy('signing')
    // The run's end hands its cloud reservation to the upload queue to
    // settle. That request needs this session: submitted first, the
    // settle answers 401 and the reservation outlives the sign-out. Only
    // the queue in this tab can be waited on; one held by another tab
    // carries on there.
    const queue = uploadQueue()
    if (queue) await Promise.race([queue.idle(), new Promise((r) => setTimeout(r, QUEUE_WAIT_MS))])
    // Escape during the wait closes the dialog, and that was a no.
    if (!dialog.current?.open) return
    form.current?.requestSubmit()
  }

  return (
    // A click inside is never "a choice made in the menu": a menu's own
    // handlers must not treat a press inside this dialog as a choice made
    // in the menu and close it out from under the press that confirms it.
    <form ref={form} action={action} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className={TRIGGER[variant]}
      >
        <LogOut aria-hidden className="h-4 w-4" />
        {t('signOut.action')}
      </button>
      {/* Without script nothing can open the dialog, so the plain form
          submit stays available as the floor. */}
      <noscript>
        <button type="submit" className={TRIGGER[variant]}>
          {t('signOut.action')}
        </button>
      </noscript>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setBusy(null)}
        onClick={(e) => {
          // The backdrop is the dialog element itself.
          if (e.target === dialog.current) dialog.current?.close()
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-float border border-rule bg-ground p-5 text-ink shadow-float backdrop:bg-black/40"
      >
        <h2 id={titleId} className="font-text text-lg font-semibold">
          {t('signOut.title', { name: BRAND.name })}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {t('signOut.audioStays')}
        </p>
        {running ? (
          <p role="status" className="mt-3 text-sm leading-relaxed text-ink">
            {t('signOut.stillGenerating')}
          </p>
        ) : null}
        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            disabled={busy === 'signing'}
            className={`${BUTTON} border border-rule text-ink hover:border-rule-strong hover:bg-ground-sunk`}
          >
            {t('signOut.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy !== null}
            className={`${BUTTON} bg-ink font-semibold text-ground hover:opacity-90`}
          >
            {busy === 'stopping'
              ? t('signOut.stopping')
              : busy === 'signing'
                ? t('signOut.signingOut')
                : running
                  ? t('signOut.stopAndSignOut')
                  : t('signOut.action')}
          </button>
        </div>
      </dialog>
    </form>
  )
}
