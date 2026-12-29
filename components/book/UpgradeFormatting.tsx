'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FileUp } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { BOOK_ACCEPT } from '@/lib/book/formats'
import { upgradeFromFile } from '@/lib/upload/upgrade'
import { BRAND } from '@/lib/brand'

type Phase = { kind: 'idle' } | { kind: 'working'; pct: number } | { kind: 'done' } | { kind: 'failed'; message: string }

/**
 * Upgrade formatting, offered on a book uploaded before the reader kept
 * each book's own markup: the reader chooses the book's file again, and
 * if its text is the text already here, the book reads as it was set and
 * every passage - its audio, marks and notes - stays exactly where it was.
 */
export function UpgradeFormatting({ bookId }: { bookId: string }) {
  const t = useTranslations('book')
  const router = useRouter()
  const input = useRef<HTMLInputElement | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })

  const run = async (file: File) => {
    setPhase({ kind: 'working', pct: 0 })
    const result = await upgradeFromFile(bookId, file, (f) => setPhase({ kind: 'working', pct: Math.round(f * 100) }))
    if (result.ok) {
      setPhase({ kind: 'done' })
      router.refresh()
    } else {
      setPhase({ kind: 'failed', message: result.message })
    }
  }

  if (phase.kind === 'done') {
    return (
      <p role="status" className="font-text text-[15px] leading-relaxed text-ink">
        {t('upgrade.done')}
      </p>
    )
  }

  const working = phase.kind === 'working'
  return (
    <div className="flex flex-col gap-3">
      <p className="font-text text-[15px] leading-relaxed text-ink-soft">
        {t('upgrade.intro', { brand: BRAND.name })}
      </p>
      <input
        ref={input}
        type="file"
        accept={BOOK_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void run(file)
        }}
      />
      <button
        type="button"
        disabled={working}
        onClick={() => input.current?.click()}
        className="press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border border-rule-strong px-5 font-text text-[15px] font-semibold text-ink transition-colors hover:bg-ground-sunk disabled:cursor-progress disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        <FileUp aria-hidden className="h-4 w-4" />
        {working ? (
          <span>
            {t.rich('upgrade.reading', {
              percent: phase.pct,
              n: (c) => <span className="font-band tabular-nums">{c}</span>,
            })}
          </span>
        ) : (
          t('upgrade.button')
        )}
      </button>
      {phase.kind === 'failed' ? (
        <p role="status" className="font-text text-[15px] leading-relaxed text-ink">
          {phase.message}
        </p>
      ) : null}
    </div>
  )
}
