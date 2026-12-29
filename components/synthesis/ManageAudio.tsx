'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, Trash2 } from 'lucide-react'
import { formatBytes } from '@/lib/storage/format'
import { usePresence } from '@/hooks/usePresence'
import type { AudioTally } from '@/hooks/useAudioInventory'
import type { DeleteOutcome } from '@/lib/audio/delete-audio'
import type { Translator } from '@/i18n/types'

/** "Frees 48 MB in the cloud and 12 MB in this browser" - only the places that hold any. */
function frees(tally: AudioTally, t: Translator): string | null {
  const cloud = tally.cloudBytes > 0 ? formatBytes(tally.cloudBytes) : null
  const local = tally.localBytes > 0 ? formatBytes(tally.localBytes) : null
  if (cloud && local) return t('manage.freesBoth', { cloud, local })
  if (cloud) return t('manage.freesCloud', { cloud })
  if (local) return t('manage.freesLocal', { local })
  return null
}

/** One line of what the tally is: its size, when there is one to state. */
function tallyLine(tally: AudioTally): string {
  const bytes = tally.cloudBytes + tally.localBytes
  return bytes > 0 ? formatBytes(bytes) : ''
}

/**
 * Deleting only the audio, never the book: one voice, or every voice.
 *
 * Unfolded rather than behind the danger zone: removing audio to make room,
 * or to generate again in another voice, is ordinary housekeeping, and the
 * two-press confirm - stating exactly what goes and what it frees - is the
 * guard, not hiding the control. Shown only when there is audio to remove.
 *
 * `blockedReason` is why neither can run right now (a run, a transfer, the
 * book living in another browser), said in words under the actions rather
 * than as a grey button with nothing to explain it.
 */
export function ManageAudio({
  voiceName,
  voice,
  all,
  blockedReason,
  onDelete,
}: {
  voiceName: string
  /** The current voice's tally; null when it has no audio. */
  voice: AudioTally | null
  all: AudioTally & { voices: number }
  blockedReason: string | null
  onDelete: (scope: 'voice' | 'all') => Promise<DeleteOutcome>
}) {
  const t = useTranslations('synthesis')
  return (
    // Titled by the studio's "Delete audio" group around it.
    <section aria-label={t('manage.label')}>
      <div className="mt-3 flex flex-col divide-y divide-rule">
        {voice ? (
          <DeleteRow
            title={t('manage.voiceTitle', { voice: voiceName })}
            tally={tallyLine(voice)}
            detail={t('manage.voiceDetail')}
            action={t('manage.voiceAction')}
            question={t.rich('manage.voiceQuestion', {
              voice: voiceName,
              frees: frees(voice, t) ?? '',
              v: (chunks) => <span className="text-ink">{chunks}</span>,
            })}
            blocked={blockedReason !== null}
            onConfirm={() => onDelete('voice')}
          />
        ) : null}
        <DeleteRow
          title={t('manage.allTitle')}
          tally={[all.voices > 1 ? t('manage.voiceCount', { count: all.voices }) : '', tallyLine(all)].filter(Boolean).join(' · ')}
          detail={t('manage.allDetail')}
          action={t('manage.allAction')}
          question={t.rich(all.voices > 1 ? 'manage.allQuestionVoices' : 'manage.allQuestion', {
            count: all.voices,
            frees: frees(all, t) ?? '',
            n: (chunks) => <span className="tnum text-ink">{chunks}</span>,
          })}
          blocked={blockedReason !== null}
          onConfirm={() => onDelete('all')}
        />
      </div>
      {blockedReason ? <p className="mt-3 text-xs leading-relaxed text-ink-soft">{blockedReason}</p> : null}
    </section>
  )
}

type Phase = { kind: 'idle' } | { kind: 'confirming' } | { kind: 'deleting' } | { kind: 'refused'; message: string }

/**
 * The same two presses as DeleteBook: hours of inference, no undo. The
 * question is the real count in the voice's own name and the space it
 * frees, not "are you sure?".
 */
function DeleteRow({
  title,
  tally,
  detail,
  action,
  question,
  blocked,
  onConfirm,
}: {
  title: string
  tally: string
  detail: string
  action: string
  question: React.ReactNode
  blocked: boolean
  onConfirm: () => Promise<DeleteOutcome>
}) {
  const t = useTranslations('synthesis')
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const armed = phase.kind === 'confirming' || phase.kind === 'deleting'
  const confirm = usePresence<HTMLDivElement>(armed, { direction: 'up' })

  const run = async () => {
    // Guarded rather than merely disabled: a double press lands before
    // React has re-rendered the disabled attribute.
    if (phase.kind === 'deleting') return
    setPhase({ kind: 'deleting' })
    try {
      const outcome = await onConfirm()
      setPhase(outcome.ok ? { kind: 'idle' } : { kind: 'refused', message: outcome.message })
    } catch {
      setPhase({ kind: 'refused', message: t('manage.unreachable') })
    }
  }

  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-baseline gap-x-2 font-text text-[0.9375rem] font-semibold text-ink">
        {title}
        <span className="font-normal text-xs text-ink-faint tnum">{tally}</span>
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{detail}</p>
      {armed ? null : (
        <button
          type="button"
          onClick={() => setPhase({ kind: 'confirming' })}
          disabled={blocked}
          className="press mt-2 inline-flex h-8 items-center gap-2 rounded-control border border-rule px-3 font-text text-[0.875rem] text-ink-soft hover:border-failed hover:text-failed disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-rule disabled:hover:text-ink-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <Trash2 aria-hidden className="h-3.5 w-3.5" />
          {action}
        </button>
      )}
      {confirm.mounted ? (
        <div ref={confirm.ref} className="m-rise mt-2 flex flex-col gap-2">
          <p role="alert" className="max-w-[52ch] text-xs leading-relaxed text-ink-soft">
            {question}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void run()}
              disabled={phase.kind === 'deleting' || blocked}
              className="press inline-flex h-8 items-center gap-2 rounded-control bg-failed px-3.5 font-text text-[0.875rem] font-semibold text-ground hover:opacity-90 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {phase.kind === 'deleting' ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : null}
              {phase.kind === 'deleting' ? t('manage.deleting') : t('manage.deletePermanently')}
            </button>
            <button
              type="button"
              onClick={() => setPhase({ kind: 'idle' })}
              disabled={phase.kind === 'deleting'}
              className="press inline-flex h-8 items-center rounded-control border border-rule px-3 font-text text-[0.875rem] text-ink hover:border-rule-strong hover:bg-ground-sunk disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {t('manage.keepIt')}
            </button>
          </div>
        </div>
      ) : null}
      {phase.kind === 'refused' ? (
        <div className="m-fade mt-2 flex gap-3">
          <span aria-hidden className="w-px shrink-0 bg-cut" />
          <p role="alert" className="max-w-[52ch] text-xs leading-relaxed text-ink-soft">
            {phase.message}
          </p>
        </div>
      ) : null}
    </div>
  )
}
