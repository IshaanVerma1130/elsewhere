'use client'

import { useId, useRef, useState } from 'react'
import { Loader2, MessageSquare, Paperclip, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  FEEDBACK_MAX_FILES,
  FEEDBACK_MAX_MESSAGE,
  FEEDBACK_TYPES,
  attachmentProblem,
} from '@/lib/feedback/limits'

export type FeedbackVariant = 'tab' | 'footer' | 'labelled'

const TRIGGER: Record<FeedbackVariant, string> = {
  // Beside Library and Store: words, not a button - icon and label on every
  // screen, so a phone can see it and it sits on the same line as its neighbours.
  tab: 'press inline-flex h-8 shrink-0 items-center gap-1.5 px-2 font-text text-[0.9375rem] text-ink-soft transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]',
  footer: 'transition-colors duration-200 hover:text-ink',
  labelled:
    'press inline-flex h-9 items-center gap-2 rounded-control border border-rule-strong px-3.5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]',
}

const BUTTON =
  'press inline-flex h-8 items-center rounded-control px-3.5 font-text text-[0.875rem] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

const size = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/**
 * A feedback form in a modal, mailed to the operator.
 *
 * The same native <dialog> as the sign-out question, for the same reasons:
 * Esc, the focus trap and an inert page behind it are the platform's job.
 * It does NOT close on a backdrop click, and closing leaves the draft where
 * it was - a stray click should not cost someone a message they wrote
 * carefully. Only a send empties it.
 */
export function FeedbackButton({ variant, label }: { variant: FeedbackVariant; label?: string }) {
  const t = useTranslations('misc')
  const dialog = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [message, setMessage] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')

  function add(picked: FileList | null) {
    if (!picked) return
    const next = [...files, ...Array.from(picked)]
    const problem = attachmentProblem(next)
    if (problem) {
      setError(problem)
    } else {
      setError(null)
      setFiles(next)
    }
    // So choosing the same file again after removing it still fires.
    if (picker.current) picker.current.value = ''
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (state === 'sending' || !message.trim()) return
    setState('sending')
    setError(null)
    const body = new FormData()
    body.set('message', message)
    body.set('page', window.location.pathname)
    for (const f of files) body.append('files', f)
    try {
      const res = await fetch('/api/feedback', { method: 'POST', body })
      if (res.ok) {
        setMessage('')
        setFiles([])
        setState('sent')
        return
      }
      const reason = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
      setError(
        res.status === 429
          ? t('feedback.tooMany')
          : (reason ?? t('feedback.sendFailed')),
      )
    } catch {
      setError(t('feedback.unreachable'))
    }
    setState('idle')
  }

  function close() {
    dialog.current?.close()
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          if (state === 'sent') setState('idle')
          dialog.current?.showModal()
        }}
        className={TRIGGER[variant]}
      >
        {variant === 'tab' || variant === 'labelled' ? <MessageSquare aria-hidden className="h-4 w-4 shrink-0" /> : null}
        <span>{label ?? t('feedback.label')}</span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-float border border-rule bg-ground p-5 text-ink shadow-float backdrop:bg-black/40"
      >
        {state === 'sent' ? (
          <div>
            <h2 id={titleId} className="font-text text-lg font-semibold">
              {t('feedback.thanks')}
            </h2>
            <p role="status" className="mt-2 text-sm leading-relaxed text-ink-soft">
              {t('feedback.sentBody')}
            </p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={close} className={`${BUTTON} bg-ink font-semibold text-ground hover:opacity-90`}>
                {t('feedback.close')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={send}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id={titleId} className="font-text text-lg font-semibold">
                  {t('feedback.title')}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                  {t('feedback.intro')}
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label={t('feedback.close')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-soft transition-colors duration-200 hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>

            <label htmlFor={`${titleId}-message`} className="sr-only">
              {t('feedback.fieldLabel')}
            </label>
            <textarea
              id={`${titleId}-message`}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={FEEDBACK_MAX_MESSAGE}
              rows={6}
              required
              disabled={state === 'sending'}
              placeholder={t('feedback.placeholder')}
              className="mt-4 w-full resize-y rounded-control border border-field-edge bg-ground px-3 py-2 font-text text-[0.9375rem] leading-relaxed text-ink placeholder:text-ink-faint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            />

            {files.length > 0 ? (
              <ul className="mt-3 space-y-1.5">
                {files.map((f, i) => (
                  <li
                    key={`${f.name}-${i}`}
                    className="flex items-center gap-2 rounded-control bg-ground-sunk px-2.5 py-1.5 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
                    <span className="shrink-0 text-xs text-ink-faint">{size(f.size)}</span>
                    <button
                      type="button"
                      onClick={() => setFiles(files.filter((_, j) => j !== i))}
                      disabled={state === 'sending'}
                      aria-label={t('feedback.remove', { name: f.name })}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-control text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
                    >
                      <X aria-hidden className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <input
              ref={picker}
              type="file"
              multiple
              accept={FEEDBACK_TYPES.join(',')}
              onChange={(e) => add(e.target.files)}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
            />
            <button
              type="button"
              onClick={() => picker.current?.click()}
              disabled={state === 'sending' || files.length >= FEEDBACK_MAX_FILES}
              className={`${BUTTON} mt-3 gap-1.5 border border-rule px-3 text-ink hover:border-rule-strong hover:bg-ground-sunk`}
            >
              <Paperclip aria-hidden className="h-4 w-4" />
              {t('feedback.attach')}
            </button>
            <p className="mt-1.5 text-xs text-ink-faint">{t('feedback.limits', { count: FEEDBACK_MAX_FILES })}</p>

            {error ? (
              <p role="alert" className="mt-3 text-sm leading-relaxed text-failed">
                {error}
              </p>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={close}
                disabled={state === 'sending'}
                className={`${BUTTON} border border-rule text-ink hover:border-rule-strong hover:bg-ground-sunk`}
              >
                {t('feedback.cancel')}
              </button>
              <button
                type="submit"
                disabled={state === 'sending' || !message.trim()}
                className={`${BUTTON} gap-1.5 bg-ink font-semibold text-ground hover:opacity-90`}
              >
                {state === 'sending' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                {state === 'sending' ? t('feedback.sending') : t('feedback.title')}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}
