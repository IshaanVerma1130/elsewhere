'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Translator } from '@/i18n/types'
import { usePresence } from '@/hooks/usePresence'
import { Save, Upload, Loader2 } from 'lucide-react'
import {
  packBackup,
  readBackupHeader,
  backupDataOffset,
  planRestore,
  BackupFormatError,
  BackupMismatchError,
  type BackupEntry,
  type BackupHeader,
} from '@/lib/audio/backup'
import { openAudioStore } from '@/lib/audio/browser-store'
import { deviceLabel } from '@/lib/audio/device'
import type { Presence } from '@/lib/audio/presence'
import { formatBytes } from '@/lib/storage/format'
import { useLocalAudio } from '@/components/player/LocalAudio'

/** Filesystem-unsafe characters stripped the same way exportFilename (lib/audio/export.ts) does. */
function backupFilename(bookTitle: string): string {
  return `${bookTitle.replace(/[/\\?%*:|"<>]/g, '-')} — audio backup.abk`
}

/** Same compound identity IndexedDbAudioStore keys renditions by - used here only to tell "already held" apart from what a restore still has to write (R-B3). */
function tripleKey(chunkId: string, providerId: string, voiceId: string): string {
  return `${chunkId}|${providerId}|${voiceId}`
}

type DownloadOutcome = { ok: true } | { ok: false; reason: 'no-store' | 'no-audio' | 'failed' }

/**
 * Packs every voice's held audio for a book and downloads it, for
 * `AudioBackup`'s "Save a backup".
 */
async function downloadBackup(
  bookId: string,
  bookTitle: string,
  onProgress?: (done: number, total: number) => void,
): Promise<DownloadOutcome> {
  try {
    const store = await openAudioStore()
    if (!store) return { ok: false, reason: 'no-store' }
    const held = await store.heldRenditions(bookId)
    const parts: { chunkId: string; providerId: string; voiceId: string; durationMs: number; bytes: Blob }[] = []
    let done = 0
    for (const h of held) {
      const bytes = await store.get(h.chunkId, h.providerId, h.voiceId)
      if (bytes) {
        parts.push({ chunkId: h.chunkId, providerId: h.providerId, voiceId: h.voiceId, durationMs: h.durationMs, bytes })
      }
      done += 1
      onProgress?.(done, held.length)
    }
    if (parts.length === 0) return { ok: false, reason: 'no-audio' }

    const blob = packBackup({ bookId, bookTitle, createdAt: new Date().toISOString() }, parts)
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = backupFilename(bookTitle)
      a.click()
    } finally {
      // Revoked immediately, same as ExportButton (components/export/ExportButton.tsx):
      // the download is already handed off, and holding the URL pins a
      // book-sized blob in memory for the rest of the tab's life otherwise.
      URL.revokeObjectURL(url)
    }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

type SavePhase =
  | { kind: 'idle' }
  | { kind: 'collecting'; done: number; total: number }
  | { kind: 'failed'; message: string }

type RestorePhase =
  | { kind: 'idle' }
  /** Only when another browser is the home (R-B1): the reader is about to take this book's home away from it. */
  | { kind: 'confirming' }
  | { kind: 'restoring'; doneBytes: number; totalBytes: number }
  /** Claiming the home again after a restore wrote its slices but the claim failed (I8). */
  | { kind: 'claiming' }
  /**
   * `claim` is set when the slices are already written and only the home
   * claim failed (I8): the retry is the claim alone - no file, nothing
   * rewritten - and `takeover` says which claim it was.
   */
  | { kind: 'failed'; message: string; claim?: { takeover: boolean } }

/**
 * I8 (final review): after the slices are written, only the claim is left.
 * Says what actually refused it, and what to do.
 */
function claimFailedMessage(error: string | undefined, t: Translator): string {
  if (error === 'busy' || error === 'moving') return t('backup.claimBusy')
  return t('backup.claimFailed')
}

/**
 * "Save a backup" / "Restore from a backup" (Task 16b): the escape hatch for
 * a device book's audio, since it lives only in this browser's IndexedDB and
 * the server keeps no copy. Shown in "Where it lives" for every device
 * book. Save is offered only for this browser's own copy (`ok`/
 * `missing-here`); where another browser is the home (`elsewhere`, or
 * `stale-here` - which is also what a restore whose home claim failed turns
 * into, I8) only Restore is, since this browser is not the source of truth
 * for those bytes. Never for a cloud book (that audio already has a server
 * copy).
 */
export function AudioBackup({
  bookId,
  bookTitle,
  presence,
  bookDeviceLabel,
  running,
  transferActive,
  onRestored,
}: {
  bookId: string
  bookTitle: string
  presence: Presence
  /** The label of the device this book is currently home on - only meaningful (and only read) for 'elsewhere' presence's confirmation. */
  bookDeviceLabel: string | null
  /** R-B2: a generation run for this book is active in this tab. */
  running: boolean
  /** R-B2: this book has a live entry in useTransferStore.byBook. */
  transferActive: boolean
  /** Called once a restore has written something and/or changed this book's home, so the caller can refresh presence and storage. */
  onRestored: () => void
}) {
  const t = useTranslations('storage')
  const [savePhase, setSavePhase] = useState<SavePhase>({ kind: 'idle' })
  const [restorePhase, setRestorePhase] = useState<RestorePhase>({ kind: 'idle' })
  const fileInputRef = useRef<HTMLInputElement>(null)
  // The reader's held set - "N of M ready", the scrubber, what the
  // transport can play - is read once and re-read only when told. A
  // restore writes straight into the store, so it has to say so itself,
  // or the page reports "No audio yet" over a full book until a reload.
  const { refresh: refreshHeld } = useLocalAudio()
  // Fix round 1, finding 3: the same enter/exit pattern AudioStudioDrawer's
  // own confirmArea uses (DESIGN.md, "Leaving" - exits faster than
  // entrances) - this used to unmount the 'elsewhere' confirmation with no
  // exit at all the instant restorePhase left 'confirming'.
  const confirming = usePresence<HTMLDivElement>(restorePhase.kind === 'confirming', { direction: 'up' })

  // R-B2: disabled while a transfer or a run owns this book's bytes, or
  // while presence itself says one is in flight (the reservation-scoped
  // states a transfer entry does not always cover, e.g. another device
  // uploading this book to the cloud).
  const busy = transferActive || running || presence.kind === 'moving' || presence.kind === 'uploading'
  const disabledReason = running
    ? t('backup.waitStop')
    : busy
      ? t('backup.waitTransfer')
      : undefined

  const saving = savePhase.kind === 'collecting'
  const restoring =
    restorePhase.kind === 'restoring' || restorePhase.kind === 'confirming' || restorePhase.kind === 'claiming'
  // Another browser is this book's home: a restore here takes the home over.
  const homeElsewhere = presence.kind === 'elsewhere' || presence.kind === 'stale-here'
  const saveDisabled = busy || saving || restoring
  const restoreDisabled = busy || saving || restoring

  async function save() {
    setSavePhase({ kind: 'collecting', done: 0, total: 0 })
    const outcome = await downloadBackup(bookId, bookTitle, (done, total) =>
      setSavePhase({ kind: 'collecting', done, total }),
    )
    setSavePhase(
      outcome.ok
        ? { kind: 'idle' }
        : {
            kind: 'failed',
            message:
              outcome.reason === 'no-audio'
                ? t('backup.noAudio')
                : t('backup.makeFailed'),
          },
    )
  }

  /**
   * R-B1: order is plan -> write slices -> POST home. `takeover` is true
   * only when another browser is the home (the confirmation above): C1
   * (final review) - this used to send `reset`, which deletes every
   * rendition row of the book, i.e. the very rows the plan had just matched
   * the slices against. The restored passages lost their server durations
   * and the backup could never match again. A takeover claims the home and
   * keeps every row. A plain claim on this device's own book needs neither.
   * If the home POST fails, the slices already written stay - harmless -
   * and the retry is the claim alone (I8).
   */
  async function claimHome(takeover: boolean): Promise<boolean> {
    try {
      const store = await openAudioStore()
      if (!store) {
        setRestorePhase({ kind: 'failed', message: t('backup.cannotStore') })
        return false
      }
      const deviceId = await store.deviceId()
      const res = await fetch(`/api/books/${bookId}/home`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          to: 'device',
          deviceId,
          label: deviceLabel(navigator.userAgent),
          ...(takeover ? { takeover: true } : {}),
        }),
      })
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { error?: string }
        setRestorePhase({ kind: 'failed', message: claimFailedMessage(detail.error, t), claim: { takeover } })
        return false
      }
      return true
    } catch {
      setRestorePhase({ kind: 'failed', message: claimFailedMessage(undefined, t), claim: { takeover } })
      return false
    }
  }

  async function retryClaim(takeover: boolean) {
    setRestorePhase({ kind: 'claiming' })
    const ok = await claimHome(takeover)
    if (ok) setRestorePhase({ kind: 'idle' })
    onRestored()
  }

  async function restore(file: File, takeover: boolean) {
    setRestorePhase({ kind: 'restoring', doneBytes: 0, totalBytes: 0 })

    let header: BackupHeader
    try {
      header = await readBackupHeader(file)
    } catch (err) {
      setRestorePhase({
        kind: 'failed',
        message: err instanceof BackupFormatError ? err.message : t('backup.notBackup'),
      })
      return
    }

    const store = await openAudioStore()
    if (!store) {
      setRestorePhase({ kind: 'failed', message: t('backup.cannotStore') })
      return
    }

    let serverRenditions: { chunkId: string; providerId: string; voiceId: string; durationMs: number }[]
    try {
      const res = await fetch(`/api/books/${bookId}/renditions`, { cache: 'no-store' })
      if (!res.ok) throw new Error('renditions fetch failed')
      const data = (await res.json()) as { renditions: typeof serverRenditions }
      serverRenditions = data.renditions
    } catch {
      setRestorePhase({ kind: 'failed', message: t('backup.checkFailed') })
      return
    }

    let plan: { restore: BackupEntry[]; skipped: number }
    try {
      plan = planRestore(header, bookId, serverRenditions)
    } catch (err) {
      if (err instanceof BackupMismatchError) {
        setRestorePhase({ kind: 'failed', message: t('backup.wrongBook', { title: header.bookTitle }) })
        return
      }
      throw err
    }

    // Fix round 1, finding 1: nothing in the backup matched the server's
    // own list of this book's passages - stop here, before any write or
    // home POST. Reaching the home POST anyway with an empty plan used to
    // mean the 'elsewhere' path (then reset: true) could demote the device that
    // actually holds this book's audio while this browser had restored
    // zero passages from it - a real loss dressed up as a successful move.
    if (plan.restore.length === 0) {
      setRestorePhase({ kind: 'failed', message: t('backup.noMatch') })
      return
    }

    // R-B3: an entry this browser already holds needs no write - it still
    // counts toward what was restored, just not toward bytes actually
    // moved.
    let already: { chunkId: string; providerId: string; voiceId: string }[]
    try {
      already = await store.heldRenditions(bookId)
    } catch {
      // Fix round 1, finding 2: this used to run outside every try/catch -
      // a rejection here (a full IndexedDB read failing) left restorePhase
      // stuck at 'restoring' forever: both buttons disabled, no message,
      // nothing for the reader to do about it.
      setRestorePhase({
        kind: 'failed',
        message: t('backup.heldFailed'),
      })
      return
    }
    const alreadyKeys = new Set(already.map((h) => tripleKey(h.chunkId, h.providerId, h.voiceId)))
    const toWrite = plan.restore.filter((e) => !alreadyKeys.has(tripleKey(e.chunkId, e.providerId, e.voiceId)))
    const totalBytes = toWrite.reduce((n, e) => n + e.length, 0)

    try {
      const dataStart = await backupDataOffset(file)
      let doneBytes = 0
      for (const entry of toWrite) {
        const start = dataStart + entry.offset
        const bytes = file.slice(start, start + entry.length)
        await store.put({
          chunkId: entry.chunkId,
          bookId,
          providerId: entry.providerId,
          voiceId: entry.voiceId,
          durationMs: entry.durationMs,
          bytes,
        })
        doneBytes += entry.length
        setRestorePhase({ kind: 'restoring', doneBytes, totalBytes })
      }
    } catch {
      setRestorePhase({
        kind: 'failed',
        message: t('backup.stoppedPartway'),
      })
      // What did land is playable; show it.
      refreshHeld()
      return
    }
    refreshHeld()

    if (await claimHome(takeover)) setRestorePhase({ kind: 'idle' })
    onRestored()
  }

  function onRestoreClick() {
    if (homeElsewhere) {
      setRestorePhase({ kind: 'confirming' })
      return
    }
    fileInputRef.current?.click()
  }

  function onFileChosen(file: File) {
    void restore(file, homeElsewhere)
  }

  const showSave = !homeElsewhere
  const pendingClaim = restorePhase.kind === 'failed' ? restorePhase.claim : undefined

  return (
    <div className="mt-4 border-t border-rule pt-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".abk"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFileChosen(file)
        }}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {showSave ? (
          <button
            type="button"
            onClick={() => void save()}
            disabled={saveDisabled}
            data-tip={saveDisabled ? disabledReason : undefined}
            className="press inline-flex h-8 items-center gap-1.5 rounded-control border border-rule px-3 font-text text-xs text-ink hover:border-rule-strong hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {saving ? (
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save aria-hidden className="h-3.5 w-3.5" />
            )}
            {savePhase.kind === 'collecting'
              ? t('backup.collecting', { done: String(savePhase.done), total: String(savePhase.total) })
              : t('backup.save')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onRestoreClick}
          disabled={restoreDisabled}
          data-tip={restoreDisabled ? disabledReason : undefined}
          className="press inline-flex h-8 items-center gap-1.5 rounded-control border border-rule px-3 font-text text-xs text-ink hover:border-rule-strong hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          {restorePhase.kind === 'restoring' ? (
            <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload aria-hidden className="h-3.5 w-3.5" />
          )}
          {t('backup.restore')}
        </button>
      </div>

      {showSave ? (
        <p className="mt-2 text-xs leading-relaxed text-ink-soft">
          {t('backup.note')}
        </p>
      ) : null}

      {savePhase.kind === 'failed' ? (
        <p role="alert" className="mt-2 text-xs leading-relaxed text-ink-soft">
          {savePhase.message}
        </p>
      ) : null}

      {confirming.mounted ? (
        <div ref={confirming.ref} className="m-rise mt-3">
          <p role="alert" className="max-w-[52ch] text-xs leading-relaxed text-ink-soft">
            {bookDeviceLabel != null ? t('backup.confirmNamed', { device: bookDeviceLabel }) : t('backup.confirmUnnamed')}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="press inline-flex h-8 items-center rounded-control bg-ink px-3 font-text text-xs font-semibold text-ground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {t('backup.chooseFile')}
            </button>
            <button
              type="button"
              onClick={() => setRestorePhase({ kind: 'idle' })}
              className="font-text text-xs text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink hover:text-ink"
            >
              {t('backup.neverMind')}
            </button>
          </div>
        </div>
      ) : null}

      {restorePhase.kind === 'restoring' ? (
        <div className="mt-3">
          <p className="font-text text-xs text-ink tnum">
            {t('backup.restoring', {
              done: formatBytes(restorePhase.doneBytes),
              total: formatBytes(restorePhase.totalBytes),
            })}
          </p>
          {/* Same byte-bar visual as TransferPanel (components/storage/TransferPanel.tsx) - the addendum's
              instruction to reuse it, rather than a second progress idiom for what is, to the reader,
              the same kind of wait. */}
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={restorePhase.totalBytes}
            aria-valuenow={restorePhase.doneBytes}
            aria-valuetext={t('transfer.bytesOf', {
              done: formatBytes(restorePhase.doneBytes),
              total: formatBytes(restorePhase.totalBytes),
            })}
            className="relative mt-2 h-2 w-full overflow-hidden bg-ground-sunk"
          >
            <div
              className="h-full origin-left bg-cut transition-transform duration-700 ease-[var(--ease-out)]"
              style={{
                transform: `scaleX(${restorePhase.totalBytes ? restorePhase.doneBytes / restorePhase.totalBytes : 0})`,
              }}
            />
          </div>
        </div>
      ) : null}

      {restorePhase.kind === 'failed' ? (
        <p role="alert" className="mt-2 max-w-[52ch] text-xs leading-relaxed text-ink-soft">
          {restorePhase.message}
        </p>
      ) : null}

      {/* I8: the slices are in this browser and only the claim is left -
          retried on its own, without the file and without touching what
          was restored. */}
      {pendingClaim || restorePhase.kind === 'claiming' ? (
        <button
          type="button"
          // A plain claim that failed because another browser became the
          // home meanwhile is retried as a takeover once presence says so -
          // the button's own label is the reader's explicit choice.
          onClick={() => void retryClaim(Boolean(pendingClaim?.takeover) || homeElsewhere)}
          disabled={restorePhase.kind === 'claiming' || busy}
          data-tip={busy ? disabledReason : undefined}
          className="press mt-2 inline-flex h-8 items-center gap-1.5 rounded-control border border-rule-strong px-3 font-text text-xs font-semibold text-ink hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          {restorePhase.kind === 'claiming' ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : null}
          {t('backup.claimHome')}
        </button>
      ) : null}
    </div>
  )
}
