'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Download, Loader2, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { openAudioStore } from '@/lib/audio/browser-store'
import { Sheet } from '@/components/chrome/Sheet'
import { PRIMARY, SECONDARY } from '@/components/account/buttons'

const CONFIRM_WORD = 'delete'
const SIGN_IN = '/signin'

/**
 * The two things an account holder is owed: a copy of what is held about
 * them, and a way to end it.
 *
 * Deletion asks twice: the word first, then a sheet that says what goes.
 * It removes every book, every position and the account itself, and cannot
 * be undone. The word keeps a misplaced click from reaching the sheet; the
 * sheet is where the person reads what is lost, and where they hear it is
 * done before the page sends them away (a deleted account otherwise just
 * vanishes into the sign-in page with no word that it worked).
 */
export function AccountData({ email, member = false }: { email: string | null; member?: boolean }) {
  const t = useTranslations('settings')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sheet, setSheet] = useState(false)
  const [done, setDone] = useState(false)

  async function destroy() {
    if (typed.trim().toLowerCase() !== CONFIRM_WORD || busy) return
    setBusy('delete')
    setError(null)
    try {
      const res = await fetch('/api/account', { method: 'DELETE' })
      if (!res.ok) {
        // 502 is the one failure with something to say: the membership could
        // not be cancelled, so the owner should try again rather than wonder.
        const body = res.status === 502 ? await res.json().catch(() => null) : null
        setError(
          typeof body?.error === 'string' ? body.error : t('data.deleteFailed'),
        )
        setBusy(null)
        setSheet(false)
        return
      }
      // The server cascade cannot reach audio held in this browser, and
      // after the account is gone nothing else ever will. Best effort:
      // a storage error must not strand someone on a deleted account.
      try {
        const store = await openAudioStore()
        if (store) for (const id of await store.heldBookIds()) await store.deleteBook(id)
      } catch {
        // Nothing to do, and the account is already gone.
      }
      setDone(true)
      setSheet(true)
      setTimeout(() => window.location.assign(SIGN_IN), 4000)
    } catch {
      setError(t('data.unreachable'))
      setBusy(null)
      setSheet(false)
    }
  }

  return (
    <div className="space-y-10">
      <section>
        <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
          {t('data.yourData.title')}
        </h2>
        <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
          {email ? t('data.yourData.bodyEmail', { email }) : t('data.yourData.bodyYou')}
        </p>
        <a
          href="/api/account/export"
          onClick={() => setBusy('export')}
          className="press inline-flex h-9 items-center gap-2 rounded-control border border-rule-strong px-3.5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk"
        >
          {busy === 'export' ? (
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          ) : (
            <Download aria-hidden className="h-4 w-4" />
          )}
          {t('data.yourData.download')}
        </a>
      </section>

      <section className="border-t border-rule pt-6">
        <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
          {t('data.delete.title')}
        </h2>
        <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
          {t('data.delete.body')}
        </p>
        {member && (
          <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
            {t.rich('data.delete.memberNote', {
              link: (c) => (
                <Link href="/refunds" className="underline underline-offset-2 hover:text-ink">
                  {c}
                </Link>
              ),
            })}
          </p>
        )}

        <label
          htmlFor="confirm-delete"
          className="mb-2 block font-text text-[0.875rem] font-semibold text-ink"
        >
          {t('data.delete.confirmLabel', { word: CONFIRM_WORD })}
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id="confirm-delete"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            className="h-9 w-40 rounded-control border border-field-edge bg-ground px-3 font-text text-[0.9375rem] text-ink transition-colors duration-200 focus-visible:border-reading"
          />
          <button
            type="button"
            onClick={() => setSheet(true)}
            disabled={typed.trim().toLowerCase() !== CONFIRM_WORD || busy !== null}
            className="press inline-flex h-9 items-center gap-2 rounded-control bg-failed px-3.5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 aria-hidden className="h-4 w-4" />
            {t('data.delete.button')}
          </button>
        </div>

        {error && (
          <div className="m-rise mt-4 flex gap-3">
            <span aria-hidden className="w-px shrink-0 bg-failed" />
            <p role="alert" className="max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {error}
            </p>
          </div>
        )}

        <Sheet
          open={sheet}
          onClose={() => {
            if (done) window.location.assign(SIGN_IN)
            else setSheet(false)
          }}
          title={done ? t('data.sheet.doneTitle') : t('data.sheet.title')}
        >
          {done ? (
            <p className="font-text text-[0.9375rem] leading-relaxed text-ink">
              {t('data.sheet.doneBody')}
            </p>
          ) : (
            <div className="space-y-3 font-text text-[0.9375rem] leading-relaxed text-ink">
              <p>
                {member ? t('data.sheet.bodyMember') : t('data.sheet.body')}
              </p>
              <p>
                <strong>{t('data.sheet.irreversible')}</strong>
              </p>
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-2 border-t border-rule pt-4">
            {done ? (
              <button type="button" onClick={() => window.location.assign(SIGN_IN)} className={PRIMARY}>
                {t('data.sheet.goToSignIn')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void destroy()}
                  disabled={busy !== null}
                  className="press inline-flex h-11 items-center gap-2 rounded-control bg-failed px-5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:opacity-60"
                >
                  {busy === 'delete' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                  {busy === 'delete' ? t('data.sheet.deleting') : t('data.sheet.delete')}
                </button>
                <button type="button" onClick={() => setSheet(false)} disabled={busy !== null} className={SECONDARY}>
                  {t('data.sheet.notNow')}
                </button>
              </>
            )}
          </div>
        </Sheet>
      </section>
    </div>
  )
}
