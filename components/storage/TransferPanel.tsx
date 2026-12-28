'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Translator } from '@/i18n/types'
import type { BookTransfer } from '@/stores/transferStore'
import { TransferRoll, type RollLine } from './TransferRoll'
import { formatBytes } from '@/lib/storage/format'

export type Chapter = { id: string; title: string; depth: number; startChunk: number }

/**
 * `t.error` is either one of the bare codes below, or an already-finished
 * sentence `lib/audio/moves.ts` built itself (e.g. "The move stopped
 * partway. Your book is still in the cloud; try again.") - this panel has
 * no registry of every message moves.ts can write, so a value it does not
 * recognise is trusted through AS PROSE only when it reads like a
 * sentence (contains a space). A bare code this panel has never seen
 * before - a raw HTTP status from upload-queue.ts's per-entry 'stuck'
 * path, or a future queue reason nobody has added copy for yet - must
 * never reach the screen as-is; it falls back to a generic sentence
 * instead.
 */
function blockCopy(error: string, tr: Translator): string {
  switch (error) {
    case 'no-reservation':
      return tr('transfer.block.noReservation')
    case 'no-home':
      return tr('transfer.block.noHome')
    case 'wrong-device':
      return tr('transfer.block.wrongDevice')
    case 'reservation-exceeded':
      return tr('transfer.block.reservationExceeded')
    case 'incomplete':
      return tr('transfer.block.incomplete')
    default:
      return /\s/.test(error) ? error : tr('transfer.block.generic')
  }
}

/**
 * Shown in the Studio while a book is moving, in either direction (spec
 * §12, "The transfer panel"). Presentational: the caller (`WhereItLives` in
 * AudioStudioDrawer.tsx) owns the mount/unmount lifecycle through
 * `usePresence`, exactly as it already does for its own fit-preview area -
 * a second, competing `usePresence` inside this component would fight the
 * same exit animation from two places.
 */
export function TransferPanel({
  transfer: t,
  lines,
  chapters,
  showDone,
  active,
  reservationKind,
  resumingLeft,
  onCancel,
  onDismiss,
  onKeepOnDevice,
  keepingOnDevice,
  choiceMessage,
}: {
  transfer: BookTransfer
  lines: RollLine[] // every passage with audio, in chunk order - looked up by chunk id, never indexed by count
  chapters: Chapter[]
  /** True once the transfer store reports 'done' - the caller keeps this mounted a beat longer to show the sentence below before it leaves. */
  showDone: boolean
  /** Fix round 1, issue 5: the Studio sheet is open - passed straight to TransferRoll, which combines it with the tab's own visibility. */
  active: boolean
  /**
   * Fix round 2: this book's live reservation kind, or null. An 'up'
   * transfer with no `move-to-cloud` reservation is a plain
   * Generate-to-cloud run showing through the same store (see
   * cancelMoveToCloud's doc comment in lib/audio/moves.ts) - Cancel would
   * dequeue passages that have nowhere else to come from, so it is
   * offered only for a real move. A 'down' transfer is unaffected: it has
   * its own abort path, nothing to do with reservations at all.
   */
  reservationKind: string | null
  /**
   * T16C, spec §12: "Reopened after an interruption: Resuming · 37
   * passages left." Set only in the brief window between a Studio open
   * that seeded the store from a stale reload (lib/storage/resume-seed.ts)
   * and the queue's own next event - null the rest of the time, including
   * for an ordinary fresh move, which has nothing to "resume" from.
   */
  resumingLeft: number | null
  /** Stops a transfer that is still running: a move-to-cloud's DELETE, or a download's abort. */
  onCancel: () => void
  /**
   * Part 5 final review, I4: a stopped transfer with nothing left to abort
   * (a failed download, an upload the queue blocked) only needs putting
   * away - the caller clears the entry and the ordinary move action returns.
   */
  onDismiss: () => void
  /** §6's other choice: stop the run, then moveToDevice(bookId) - Part 4 cancels this device's generate reservation first. */
  onKeepOnDevice: () => void
  /** I5: "Keep it on this device" is stopping the run or starting the download. */
  keepingOnDevice: boolean
  /** I5: why "Keep it on this device" did not go ahead, printed under the two choices. */
  choiceMessage: string | null
}) {
  const tr = useTranslations('storage')
  const [rate, setRate] = useState<number | null>(null)
  const samples = useRef<{ at: number; bytes: number }[]>([])

  useEffect(() => {
    const now = performance.now()
    samples.current = [...samples.current.filter((s) => now - s.at < 30_000), { at: now, bytes: t.doneBytes }]
    const first = samples.current[0]
    // Only after ten seconds of measured throughput, so the first estimate
    // is not a guess from one passage (spec §12).
    if (now - first.at > 10_000) setRate((t.doneBytes - first.bytes) / ((now - first.at) / 1000))
  }, [t.doneBytes])

  if (showDone) {
    return (
      <p className="font-text text-sm text-ink" aria-live="polite">
        {t.direction === 'up' ? tr('transfer.doneUp') : tr('transfer.doneDown')}
      </p>
    )
  }

  // Part 5 final review, I3: what the roll and the breadcrumb name comes
  // from the chunk ids the transfer actually reported - the ones finished,
  // in the order they finished, then the one moving now - never from a
  // count into reading order, which named a passage (and a chapter) that
  // was not the one moving whenever the order differed.
  const byId = new Map(lines.map((l) => [l.chunkId, l]))
  const finishedLines = t.finished.flatMap((id) => {
    const line = byId.get(id)
    return line ? [line] : []
  })
  const currentLine = t.current ? byId.get(t.current.chunkId) : undefined
  const rollLines = currentLine ? [...finishedLines, currentLine] : finishedLines
  // Between one passage finishing and the next starting there is no
  // `current`; the breadcrumb stays on the last real position rather than
  // blanking for that instant.
  const here = currentLine ?? finishedLines[finishedLines.length - 1]
  const chapter = here ? [...chapters].reverse().find((c) => c.startChunk <= here.index) : undefined
  const parent =
    chapter && chapter.depth > 0
      ? [...chapters].reverse().find((c) => c.startChunk <= chapter.startChunk && c.depth < chapter.depth)
      : undefined
  // Part 5 final review, I2: a Generate-to-cloud run's upload (or a move
  // relayed from another tab, which never saw `begin`) has no byte total -
  // its entry is created by the queue's first event with totalBytes 0. Byte
  // figures, an ETA and a bar measured against 0 were all fiction, so
  // without a real total the panel counts passages and nothing else.
  const knownTotal = t.totalBytes > 0
  const left = t.totalBytes - t.doneBytes
  const minutes = knownTotal && rate && rate > 0 ? Math.max(1, Math.round(left / rate / 60)) : null
  // An upload is only a MOVE when a move-to-cloud reservation is behind it;
  // otherwise it is a run's own passages going up.
  const heading =
    t.direction === 'down'
      ? tr('transfer.headingDown')
      : reservationKind === 'move-to-cloud'
        ? tr('transfer.headingCloud')
        : tr('transfer.headingUp')
  const sent = t.finished.length

  // §6: the queue's own block, distinct from every other 'blocked' reason -
  // the run paused because the estimate it reserved fell short, and only
  // this one gets the two-button choice.
  const reservationExceeded = t.status === 'blocked' && t.error === 'reservation-exceeded'
  const blockedMessage = t.status === 'blocked' && t.error ? blockCopy(t.error, tr) : null
  // Fix round 2: an upload's Cancel only when there is a real move-to-cloud
  // reservation behind it. I4 (final review): a download's Cancel only while
  // it is still going - a blocked download has already stopped, and a Cancel
  // there aborted nothing. Every stopped transfer Cancel cannot act on gets
  // a Dismiss instead, so the panel never becomes a dead end.
  const stopped = t.status === 'blocked'
  const canCancel = t.direction === 'down' ? !stopped : reservationKind === 'move-to-cloud'
  const canDismiss = stopped && !canCancel && !reservationExceeded

  return (
    <div>
      <p className="font-text text-sm text-ink tnum" aria-live="polite">
        {resumingLeft !== null
          ? tr('transfer.resuming', { count: resumingLeft })
          : knownTotal
            ? tr(minutes ? 'transfer.progressBytesEta' : 'transfer.progressBytes', {
                heading,
                done: formatBytes(t.doneBytes),
                total: formatBytes(t.totalBytes),
                minutes: minutes ?? 0,
              })
            : tr('transfer.progressPassages', { heading, count: sent })}
      </p>
      {knownTotal ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={t.totalBytes}
          aria-valuenow={t.doneBytes}
          aria-valuetext={tr('transfer.bytesOf', { done: formatBytes(t.doneBytes), total: formatBytes(t.totalBytes) })}
          className="relative mt-2 h-2 w-full overflow-hidden bg-ground-sunk"
        >
          <div
            className="h-full origin-left bg-cut transition-transform duration-700 ease-[var(--ease-out)]"
            style={{ transform: `scaleX(${Math.min(1, t.doneBytes / t.totalBytes)})` }}
          />
        </div>
      ) : null}

      {chapter ? (
        // Keyed per chapter so `.m-up` replays only when the chapter
        // actually changes. It was the band's 820ms print wipe (spec §12),
        // and a transfer crosses chapters every second or two - the
        // title was still wiping in when the next one replaced it. RTL +
        // bdi keeps a long title truncating from the LEFT, so the
        // chapter's own name survives the cut - the phone rule (spec §12,
        // "Phone").
        <p
          key={chapter.id}
          className="m-up mt-3 truncate font-text text-xs text-ink-soft [direction:rtl] text-left"
        >
          <bdi>
            {parent ? `${parent.title} › ` : ''}
            {chapter.title}
          </bdi>
        </p>
      ) : null}

      {t.status === 'offline' ? (
        <p className="mt-3 flex items-center gap-2 font-text text-xs text-ink">
          <span aria-hidden className="h-2 w-2 rounded-full bg-paused" /> {tr('transfer.waiting')}
        </p>
      ) : t.status === 'blocked' && blockedMessage ? (
        // Cut orange, not Failed Crimson: every one of these is a stalled,
        // recoverable state (DESIGN.md) - nothing here was attempted and
        // failed, the queue simply stopped and is waiting on the reader or
        // on room. Same 3px-mark convention as the presence notices above.
        <div className="m-fade mt-3 flex gap-3">
          <span aria-hidden className="w-[3px] shrink-0 bg-cut" />
          <div>
            <p role="alert" className="text-sm leading-relaxed text-ink-soft">
              {blockedMessage}
            </p>
            {reservationExceeded ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                <a
                  href="/account#cloud-storage"
                  className="font-text text-sm font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink"
                >
                  {tr('transfer.freeUp')}
                </a>
                <button
                  type="button"
                  onClick={onKeepOnDevice}
                  disabled={keepingOnDevice}
                  className="font-text text-sm font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {keepingOnDevice ? tr('transfer.keepingHere') : tr('transfer.keepOnDevice')}
                </button>
              </div>
            ) : null}
            {reservationExceeded && choiceMessage ? (
              <p role="alert" className="m-fade mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft">
                {choiceMessage}
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mt-2">
          <TransferRoll
            lines={rollLines}
            confirmed={finishedLines.length}
            currentProgress={t.current ? t.current.loaded / t.current.total : 0}
            active={active}
          />
        </div>
      )}

      {/* The reservation-exceeded choice already says what to do; a third,
          generic Cancel beside it would just be a worse way to make the
          same decision. Fix round 2: an upload with no move-to-cloud
          reservation behind it (a plain Generate-to-cloud run) offers no
          Cancel at all - the run's own Stop control governs it, and the
          upload queue keeps draining regardless of what the Studio shows. */}
      {!reservationExceeded && canCancel ? (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="press h-9 rounded-control px-3 font-text text-sm text-ink-soft hover:bg-ground-sunk"
          >
            {t.direction === 'up' ? tr('transfer.cancelUp') : tr('transfer.cancelDown')}
          </button>
        </div>
      ) : canDismiss ? (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="press h-9 rounded-control px-3 font-text text-sm text-ink-soft hover:bg-ground-sunk"
          >
            {tr('transfer.dismiss')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
