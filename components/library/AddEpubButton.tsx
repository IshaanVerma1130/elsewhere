'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Upload, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { UploadRing } from './UploadRing'
import { useEpubUpload } from './useEpubUpload'
import { LimitSheet } from '@/components/billing/LimitSheet'
import { BOOK_ACCEPT } from '@/lib/book/formats'

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const linkClass = `text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${focusRing}`

/** True when a drag carries files, not text or a link dragged off the page. */
function carriesFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Add book: a button that opens the file picker, and a drop anywhere on the
 * page, with a full-page "Drop to add" while a file is held over it.
 * Progress and what happened to each file show beside the button.
 */
export function AddEpubButton({ align = 'start', primary = false }: {
  /** Which edge of the button the messages hang from: the side with room. */
  align?: 'start' | 'end'
  /** The empty shelf's one action, set solid. */
  primary?: boolean
} = {}) {
  const t = useTranslations('library')
  const inputRef = useRef<HTMLInputElement>(null)
  const { stage, notices, queue, failed, busy, handleFiles, dismiss, limit, closeLimit } = useEpubUpload()
  const [dragging, setDragging] = useState(false)
  const formatsId = useId()

  useEffect(() => {
    // dragenter/leave fire for every child crossed; count them so the
    // overlay goes only when the drag has left the window.
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return
      depth += 1
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (carriesFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      // Mid-upload, the files join the queue behind it.
      void handleFiles(Array.from(e.dataTransfer?.files ?? []))
    }
    document.addEventListener('dragenter', enter)
    document.addEventListener('dragleave', leave)
    document.addEventListener('dragover', over)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('dragenter', enter)
      document.removeEventListener('dragleave', leave)
      document.removeEventListener('dragover', over)
      document.removeEventListener('drop', drop)
    }
  }, [])

  const formats = t('upload.formats')
  const label = !stage
    ? t('upload.add')
    : failed
      ? t('upload.failed')
      : queue && queue.total > 1
        ? t('upload.stageQueued', { stage: t(`upload.stage.${stage.phase}`), at: queue.at, total: queue.total })
        : t(`upload.stage.${stage.phase}`)
  const tone = failed ? 'failed' : stage?.phase === 'ready' ? 'ready' : 'work'

  return (
    <div className="relative">
      <button
        type="button"
        data-tour="add-book"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        data-tip={stage ? undefined : formats}
        data-tip-align={align === 'end' ? 'end' : undefined}
        aria-describedby={formatsId}
        className={`press inline-flex items-center gap-2 rounded-control border font-text disabled:cursor-not-allowed disabled:opacity-80 ${focusRing} ${
          primary
            ? 'glass h-11 px-5 text-[0.9375rem] font-semibold'
            : 'glass h-9 px-3.5 text-[0.875rem] font-medium'
        }`}
      >
        {stage ? (
          <span className="grid h-5 w-5 place-items-center [&_svg]:h-5 [&_svg]:w-5">
            <UploadRing
              key={stage.phase === 'reading' || stage.phase === 'chapters' ? 'parse' : 'send'}
              fraction={stage.fraction}
              tone={tone}
              label={label}
            />
          </span>
        ) : (
          <Upload aria-hidden className="h-4 w-4" />
        )}
        <span key={label} className="m-fade whitespace-nowrap">
          {label}
        </span>
      </button>
      {/* Outside the button: a button's contents are flattened into its
          name, so stage changes would go unannounced. */}
      <span id={formatsId} className="sr-only">
        {t('upload.opens', { formats })}
      </span>
      <span role="status" className="sr-only">
        {stage ? label : ''}
      </span>

      <input
        ref={inputRef}
        type="file"
        accept={BOOK_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          void handleFiles(Array.from(e.target.files ?? []))
          // Cleared so choosing the same book twice in a row still fires.
          e.target.value = ''
        }}
      />

      {notices.length > 0 ? (
        <div className={`m-rise absolute top-full z-50 mt-2 w-[min(28rem,calc(100vw-2.5rem))] max-sm:fixed max-sm:inset-x-4 max-sm:bottom-[var(--float-bottom)] max-sm:top-auto max-sm:w-auto ${align === 'end' ? 'right-0' : 'left-0'} rounded-float border border-rule bg-ground p-3 shadow-float`}>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('upload.dismiss')}
            className={`press absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink ${focusRing}`}
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
          <div className="space-y-2 pr-7">
            {notices.map((n, i) => (
              <div key={`${n.file}-${i}`} className="flex gap-2.5">
                <span aria-hidden className={`w-px shrink-0 ${n.kind === 'error' ? 'bg-failed' : 'bg-rule-strong'}`} />
                <p className="font-text text-[0.875rem] leading-relaxed text-ink-soft">
                  {n.kind === 'duplicate' && n.book ? (
                    t.rich('upload.duplicate', {
                      file: n.file,
                      title: n.book.title,
                      name: (c) => <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{c}</strong>,
                      link: (c) => (
                        <Link href={`/books/${n.book!.id}`} className={linkClass}>
                          {c}
                        </Link>
                      ),
                    })
                  ) : n.kind === 'similar' && n.book ? (
                    t.rich('upload.similar', {
                      file: n.file,
                      title: n.book.title,
                      name: (c) => <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{c}</strong>,
                      link: (c) => (
                        <Link href={`/books/${n.book!.id}`} className={linkClass}>
                          {c}
                        </Link>
                      ),
                    })
                  ) : (
                    <>
                      {n.file ? <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{n.file}</strong> : null}
                      {n.file ? ': ' : ''}
                      {n.code === 'skipped'
                        ? t('upload.skipped', { count: n.count ?? 0 })
                        : n.code === 'notBook'
                          ? t('upload.notBook', { names: n.names ?? '', formats })
                          : n.code === 'uploadFailed'
                            ? t('upload.uploadFailed')
                            : n.message}
                    </>
                  )}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Always mounted: closing an open dialog must run its close(), or focus is lost. */}
      <LimitSheet reason={limit} open={limit !== null} onClose={closeLimit} />

      {dragging ? (
        <div
          aria-hidden
          className="m-fade pointer-events-none fixed inset-0 z-50 grid place-items-center bg-ground/90"
        >
          <div className="flex flex-col items-center gap-2 rounded-float border border-dashed border-ink-faint bg-ground px-14 py-10 text-center shadow-float">
            <Upload className="mb-1 h-7 w-7 text-ink-soft" />
            <p className="font-display text-[1.5rem] font-semibold text-ink">{t('upload.dropToAdd')}</p>
            <p className="font-text text-[0.9375rem] text-ink-soft">{formats}</p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
