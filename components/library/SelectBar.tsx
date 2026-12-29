'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { DELETE_FAILED_MESSAGE, deleteBookEverywhere } from '@/lib/library/delete-book'
import { deleteMany } from '@/lib/library/delete-many'

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const QUIET = `press inline-flex h-9 items-center rounded-control px-3.5 font-text text-[0.875rem] text-ink-soft hover:bg-ground-sunk hover:text-ink disabled:opacity-50 ${focusRing}`
const DANGER = `press inline-flex h-9 items-center rounded-control bg-failed px-4 font-text text-[0.875rem] font-semibold text-ground hover:opacity-90 disabled:opacity-50 ${focusRing}`

type Phase =
  | { kind: 'choosing' }
  | { kind: 'confirming' }
  | { kind: 'deleting'; done: number; total: number }
  | { kind: 'failed'; names: string[]; message: string }

/**
 * Select mode's bar: how many, Select all, Delete, Cancel. Delete asks
 * once, inline, then deletes one book after another through the same
 * steps as a single delete, and names any that could not be deleted.
 * Over the player (z-50 at the player's own height), so they never overlap.
 */
export function SelectBar({
  selected,
  titles,
  onSelectAll,
  onCancel,
  onDeleted,
  onBusyChange,
}: {
  selected: string[]
  /** Book id -> title, to name a failure. */
  titles: Map<string, string>
  onSelectAll: () => void
  onCancel: () => void
  /** The books that went, so the shelf can drop them from the selection. */
  onDeleted: (ids: string[]) => void
  /** True while deleting, so the shelf holds still until the bar can report. */
  onBusyChange: (busy: boolean) => void
}) {
  const t = useTranslations('library')
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>({ kind: 'choosing' })
  const n = selected.length
  const deleting = phase.kind === 'deleting'

  // Esc leaves Select mode, except mid-delete: the books keep going, and
  // the bar has to stay to say how it ended.
  useEffect(() => {
    if (deleting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleting, onCancel])

  async function run() {
    const ids = [...selected]
    setPhase({ kind: 'deleting', done: 0, total: ids.length })
    onBusyChange(true)
    const { failed } = await deleteMany(ids, deleteBookEverywhere, (done, total) =>
      setPhase({ kind: 'deleting', done, total }),
    ).finally(() => onBusyChange(false))
    const failedIds = new Set(failed.map((f) => f.id))
    onDeleted(ids.filter((id) => !failedIds.has(id)))
    router.refresh()
    if (failed.length === 0) {
      onCancel()
      return
    }
    setPhase({
      kind: 'failed',
      names: failed.map((f) => titles.get(f.id) ?? t('selectBar.aBook')),
      message: failed[0].message,
    })
  }

  let body: React.ReactNode
  if (phase.kind === 'confirming') {
    body = (
      <>
        <p role="alert" className="min-w-0 flex-1 font-text text-[0.875rem] leading-snug text-ink">
          {t('selectBar.confirm', { count: n })}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => setPhase({ kind: 'choosing' })} className={QUIET}>
            {t('selectBar.keepThem')}
          </button>
          <button type="button" onClick={() => void run()} className={DANGER}>
            {t('deleteBook.deletePermanently')}
          </button>
        </div>
      </>
    )
  } else if (phase.kind === 'deleting') {
    body = (
      <p role="status" className="flex-1 font-text text-[0.875rem] text-ink tnum">
        {t('selectBar.deleting', { current: phase.done < phase.total ? phase.done + 1 : phase.total, total: phase.total })}
      </p>
    )
  } else if (phase.kind === 'failed') {
    body = (
      <>
        <p role="alert" className="min-w-0 flex-1 font-text text-[0.875rem] leading-snug text-ink">
          {t.rich('selectBar.failed', {
            count: phase.names.length,
            names: phase.names.join(', '),
            message: phase.message === DELETE_FAILED_MESSAGE ? t('deleteBook.failed') : phase.message,
            b: (c) => <span className="font-semibold">{c}</span>,
          })}
        </p>
        <button type="button" onClick={onCancel} className={QUIET}>
          {t('selectBar.dismiss')}
        </button>
      </>
    )
  } else {
    body = (
      <>
        <p role="status" className="flex-1 whitespace-nowrap font-text text-[0.875rem] font-semibold text-ink tnum">
          {t('selectBar.selected', { count: n })}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onSelectAll} className={QUIET}>
            {t('selectBar.selectAll')}
          </button>
          <button type="button" onClick={onCancel} className={QUIET}>
            {t('selectBar.cancel')}
          </button>
          <button type="button" disabled={n === 0} onClick={() => setPhase({ kind: 'confirming' })} className={DANGER}>
            {t('selectBar.delete')}
          </button>
        </div>
      </>
    )
  }

  return (
    <div
      role="region"
      aria-label={t('selectBar.label')}
      className="m-rise fixed bottom-[var(--float-bottom)] left-1/2 z-50 flex w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-2 rounded-float border border-rule bg-ground py-2 pl-5 pr-2 shadow-float"
    >
      {body}
    </div>
  )
}
