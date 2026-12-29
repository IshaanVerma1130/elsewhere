'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { useRunStore } from '@/stores/runStore'

export type RangeChapter = {
  id: string
  title: string
  depth: number
  matter: 'body' | 'front' | 'back'
  /** Highlights and bookmarks in it. */
  marked?: number
}

const SELECT =
  'h-11 w-full rounded-control border border-rule-strong bg-ground px-3 font-text text-[15px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Where narration starts and ends, for a reader who disagrees with the
 * guess (lib/book/narration-range.ts). Every chapter is offered, the
 * Opening pages included, so a book the detection opened too late or closed
 * too early can be widened as well as narrowed.
 *
 * Reloads on success: the page's contents list, its Opening pages and the
 * timeline are all built on the server from the same labels.
 */
export function NarrationRange({ bookId, chapters }: { bookId: string; chapters: RangeChapter[] }) {
  const t = useTranslations('synthesis')
  const body = chapters.filter((c) => c.matter === 'body')
  const initialFrom = (body[0] ?? chapters[0])?.id ?? ''
  const initialTo = (body[body.length - 1] ?? chapters[chapters.length - 1])?.id ?? ''
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // A reload would drop the run that is making the audio.
  const generating = useRunStore((s) => s.bookId === bookId && s.phase === 'generating')

  if (chapters.length < 2) return null

  const order = new Map(chapters.map((c, i) => [c.id, i]))
  const backwards = (order.get(from) ?? 0) > (order.get(to) ?? 0)
  const unchanged = from === initialFrom && to === initialTo
  // Chapters before the start move into the Opening pages, which shows no
  // highlights or bookmarks: they stay saved and come back with the chapter.
  const fromAt = order.get(from) ?? 0
  const hidden = chapters.reduce((sum, c, i) => (i < fromAt && c.matter !== 'front' ? sum + (c.marked ?? 0) : sum), 0)

  const apply = async () => {
    setSaving(true)
    setFailed(false)
    try {
      const res = await fetch(`/api/books/${bookId}/narration`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from, to }),
      })
      if (!res.ok) throw new Error(String(res.status))
      window.location.reload()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }

  const options = chapters.map((c) => (
    <option key={c.id} value={c.id}>
      {`${' '.repeat(Math.min(c.depth, 3))}${c.title}`}
    </option>
  ))

  return (
    <div className="flex flex-col gap-3">
      <p className="font-text text-[15px] leading-relaxed text-ink-soft">{t('studio.narrationHelp')}</p>
      <label className="flex flex-col gap-1 font-text text-[13px] font-semibold text-ink-soft">
        {t('studio.narrationFrom')}
        <select value={from} onChange={(e) => setFrom(e.target.value)} className={SELECT}>
          {options}
        </select>
      </label>
      <label className="flex flex-col gap-1 font-text text-[13px] font-semibold text-ink-soft">
        {t('studio.narrationTo')}
        <select value={to} onChange={(e) => setTo(e.target.value)} className={SELECT}>
          {options}
        </select>
      </label>
      <button
        type="button"
        onClick={apply}
        disabled={saving || backwards || unchanged || generating}
        className="press inline-flex h-11 w-full items-center justify-center rounded-control border border-rule-strong px-5 font-text text-[15px] font-semibold text-ink transition-colors hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        {t('studio.narrationApply')}
      </button>
      {backwards ? (
        <p role="status" className="font-text text-[15px] leading-relaxed text-ink">
          {t('studio.narrationBackwards')}
        </p>
      ) : null}
      {generating ? (
        <p role="status" className="font-text text-[15px] leading-relaxed text-ink">
          {t('studio.narrationBusy')}
        </p>
      ) : null}
      {hidden > 0 && !backwards ? (
        <p role="status" className="font-text text-[15px] leading-relaxed text-ink">
          {t('studio.narrationMarksHidden', { count: hidden })}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="font-text text-[15px] leading-relaxed text-ink">
          {t('studio.narrationFailed')}
        </p>
      ) : null}
    </div>
  )
}
