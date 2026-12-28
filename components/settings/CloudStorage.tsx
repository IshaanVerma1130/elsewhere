'use client'

import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { StorageBand } from '@/components/storage/StorageBand'
import { formatBytes } from '@/lib/storage/format'
import { moveToDevice, type MoveOutcome } from '@/lib/audio/moves'
import { openAudioStore } from '@/lib/audio/browser-store'
import { clearLocalCopiesIfIdle } from '@/components/storage/UploadQueueHost'
import { useTransferStore } from '@/stores/transferStore'
import type { StorageSummary } from '@/lib/storage/summary'
import type { Translator } from '@/i18n/types'

type CloudBook = StorageSummary['books'][number]

/**
 * Account › Cloud storage (spec §12): the band, and a ruled list of every
 * book whose audio lives in the cloud - the "See what's using space" the
 * band's own fit-refusal line links to (StorageBand.tsx).
 *
 * "Move to this device" calls the same `moveToDevice`
 * (lib/audio/moves.ts) the Studio's "Where it lives" uses - a move started
 * here is the identical, already-verified operation: this browser vouches
 * for what it holds, the server flips the book's home in one transaction,
 * and the now-orphaned cloud files are freed through `deleteUnreferenced`
 * (lib/storage/home.ts) under the account's storage lock. Progress reads
 * off the same `useTransferStore` the Studio's own transfer panel does, so
 * a move started here and a Studio open on the same book never disagree.
 *
 * "Delete audio" (Task 16D, the route task-16c's report flagged as missing):
 * DELETE /api/books/[id]/audio - keeps the book, clears every rendition (all
 * voices), and nulls the book's home, the same as a never-generated book.
 * Unlike the Studio's "Remove this voice's audio" (ClearVoiceAudio,
 * AudioStudioDrawer.tsx), which only ever clears THIS BROWSER's IndexedDB
 * copy, this calls the server first - the cloud file goes through
 * `deleteUnreferenced`, under the account's storage lock, inside
 * `deleteBookAudio` (lib/storage/home.ts) - and only clears this browser's
 * own local copies (if any) once that has actually succeeded.
 */
export function CloudStorage() {
  const t = useTranslations('settings')
  const [storage, setStorage] = useState<StorageSummary | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/storage', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as Partial<StorageSummary>
      // Shape-checked, not just `res.ok` - same defensiveness as the
      // Studio's own refreshStorage (SynthesisPanel.tsx).
      if (data.usage && Array.isArray(data.books)) setStorage(data as StorageSummary)
    } catch {
      // Best effort, same as every other storage read in the product: a
      // failed refresh just leaves the section showing whatever it last knew.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const loaded = storage !== null
  // The section is absent until the first read lands, so the browser's own
  // scroll to #cloud-storage (from a limit sheet) has nothing to find.
  useEffect(() => {
    if (loaded && window.location.hash === '#cloud-storage') {
      document.getElementById('cloud-storage')?.scrollIntoView()
    }
  }, [loaded])

  // Nothing until the first read lands, rather than a flash of "no cloud
  // books" that a moment later turns out to be wrong.
  if (!storage) return null

  const cloudBooks = storage.books.filter((b) => b.home === 'cloud')

  return (
    <section id="cloud-storage" className="mt-10 scroll-mt-20 border-t border-rule pt-6">
      <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
        {t('cloud.title')}
      </h2>
      <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
        {t('cloud.intro', { quota: formatBytes(storage.usage.quotaBytes) })}
      </p>
      <StorageBand usage={storage.usage} />
      {cloudBooks.length > 0 ? (
        <dl className="mt-6 divide-y divide-rule border-y border-rule">
          {cloudBooks.map((book) => (
            <CloudBookRow key={book.id} book={book} onSettled={refresh} />
          ))}
        </dl>
      ) : (
        <p className="mt-6 text-sm text-ink-soft">{t('cloud.empty')}</p>
      )}
    </section>
  )
}

function moveErrorMessage(outcome: Extract<MoveOutcome, { ok: false }>, t: Translator): string {
  if (outcome.reason === 'incomplete-here') {
    // I7 (final review): P5-3's ruled copy. The old sentence ("haven't
    // reached this browser yet") implied waiting would fix it; it will not -
    // those passages were made in another browser and never uploaded.
    return t('cloud.row.otherBrowser')
  }
  if (outcome.reason === 'quota') {
    // moveToDevice never actually returns this reason (that shortfall is
    // 'no-room-here' instead) - handled anyway so this stays exhaustive
    // against MoveOutcome's full shape rather than assuming one caller.
    return t('cloud.row.needs', { needed: formatBytes(outcome.needed), free: formatBytes(outcome.free) })
  }
  return outcome.message
}

type DeletePhase = 'idle' | 'confirming' | 'deleting'

function CloudBookRow({ book, onSettled }: { book: CloudBook; onSettled: () => void }) {
  const t = useTranslations('settings')
  const transfer = useTransferStore((s) => s.byBook[book.id])
  // I4 (final review): only a download still going. A failed one ends
  // 'blocked' and stays in the store; counting it read "Moving…" with both
  // buttons disabled until a reload, instead of the plain message below and
  // a row the reader can retry.
  const moving = Boolean(
    transfer && transfer.direction === 'down' && (transfer.status === 'running' || transfer.status === 'offline'),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deletePhase, setDeletePhase] = useState<DeletePhase>('idle')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // A live reservation of any kind means this book is already busy
  // (generating, or already moving) - both moveToDevice and the delete
  // route would refuse it anyway (409 busy); this just avoids a click that
  // can only fail.
  const rowBusy = busy || moving || Boolean(book.reservation)

  async function move() {
    setError(null)
    setBusy(true)
    const outcome = await moveToDevice(book.id, () => {})
    setBusy(false)
    if (!outcome.ok) setError(moveErrorMessage(outcome, t))
    onSettled()
  }

  async function deleteAudio() {
    // Guarded rather than merely disabled, same as ClearVoiceAudio: a
    // double press lands before React has re-rendered the disabled attribute.
    if (deletePhase === 'deleting') return
    setDeletePhase('deleting')
    setDeleteError(null)
    try {
      const res = await fetch(`/api/books/${book.id}/audio`, { method: 'DELETE' })
      if (res.ok) {
        // Best effort, same idiom as clearVoiceAudio and AccountData's own
        // account-delete cleanup: the server side already committed, so a
        // failure here just leaves a stale local copy this browser can't
        // play back anyway (the manifest no longer lists it) - never a
        // reason to report the delete itself as failed.
        try {
          const store = await openAudioStore()
          if (store) await clearLocalCopiesIfIdle(store, book.id)
        } catch {
          // Nothing to do - the cloud audio is already gone.
        }
        setDeletePhase('idle')
        onSettled()
        return
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      // I1 (final review): 409 means this list is stale - the book is busy,
      // or no longer a cloud book at all (it moved to a device since this
      // page read the list). Nothing was deleted on the server, so nothing
      // local is touched either; the list is re-read so the row shows the
      // truth (a book that moved away simply leaves it).
      if (res.status === 409) onSettled()
      setDeleteError(
        body?.error === 'busy'
          ? t('cloud.row.busy')
          : body?.error === 'not-cloud'
            ? t('cloud.row.notCloud')
            : t('cloud.row.deleteFailed'),
      )
    } catch {
      setDeleteError(t('cloud.row.unreachable'))
    } finally {
      setDeletePhase((p) => (p === 'deleting' ? 'idle' : p))
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="truncate font-text text-[0.9375rem] text-ink">{book.title}</p>
        <p className="font-text text-[0.8125rem] text-ink-faint tnum">{formatBytes(book.sizeBytes)}</p>
        {moving && transfer ? (
          <p className="mt-1 font-text text-[0.8125rem] text-ink-soft tnum">
            {t('cloud.row.moving', { done: formatBytes(transfer.doneBytes), total: formatBytes(transfer.totalBytes) })}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-1 max-w-[42ch] text-xs leading-relaxed text-ink-soft">
            {error}
          </p>
        ) : null}
        {deleteError ? (
          <p role="alert" className="mt-1 max-w-[42ch] text-xs leading-relaxed text-failed">
            {deleteError}
          </p>
        ) : null}
      </div>
      {deletePhase === 'confirming' || deletePhase === 'deleting' ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
          <p role="alert" className="text-xs leading-relaxed text-ink-soft">
            {t('cloud.row.confirm')}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void deleteAudio()}
              disabled={deletePhase === 'deleting'}
              className="press inline-flex h-8 items-center rounded-control bg-failed px-3 font-text text-[0.8125rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {deletePhase === 'deleting' ? t('cloud.row.deleting') : t('cloud.row.deletePermanently')}
            </button>
            <button
              type="button"
              onClick={() => setDeletePhase('idle')}
              disabled={deletePhase === 'deleting'}
              className="press inline-flex h-8 items-center rounded-control border border-rule px-3 font-text text-[0.8125rem] text-ink hover:border-rule-strong hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {t('cloud.row.keep')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void move()}
            disabled={rowBusy}
            className="press inline-flex h-8 items-center rounded-control border border-rule-strong px-3 font-text text-[0.8125rem] text-ink hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {busy || moving ? t('cloud.row.movingShort') : t('cloud.row.move')}
          </button>
          <button
            type="button"
            onClick={() => setDeletePhase('confirming')}
            disabled={rowBusy}
            className="press inline-flex h-8 items-center gap-1.5 rounded-control border border-rule px-3 font-text text-[0.8125rem] text-ink-soft hover:border-failed hover:text-failed disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            <Trash2 aria-hidden className="h-3.5 w-3.5" />
            {t('cloud.row.deleteAudio')}
          </button>
        </div>
      )}
    </div>
  )
}
