'use client'

import { useId, useState } from 'react'
import { Check, Download, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ExportChunk, ExportChapterInput, BytesForChunk } from '@/lib/audio/export'
import type { ExportMeta } from '@/lib/audio/export'
import type { MarkRow } from '@/lib/reader/marks-index'
import { formatMinutes } from '@/lib/reader/chapter-readiness'
import { exportAvailability, type ExportOption } from '@/lib/export/availability'
import { downloadNotes } from '@/lib/export/notes-download'
import { clientLog } from '@/lib/log/client'
import { useMp3Export, type ExportSource } from './useMp3Export'
import { NotesFormatChoice, useNotesFormat } from './NotesFormatChoice'

const ORDER: ExportOption[] = ['mp3', 'notes', 'both']

/**
 * The Studio's Export: the audiobook, the notes, or both, from one button.
 *
 * Radio cards rather than three buttons, the same shape as the Studio's
 * "Generate on" choice: one primary action per section, and each option
 * has room to say what it makes - or, when it cannot be had yet, why.
 *
 * Both saves two files, notes first (they are ready in a moment) and then
 * the M4B through its ordinary collect-and-confirm flow, so a partial book
 * still asks before skipping what is missing.
 */
export function ExportSection({
  meta,
  chunks,
  chapters,
  bytesForChunk,
  fresh,
  readyMs,
  rows,
  layout = 'picker',
  emphasis = 'primary',
}: {
  meta: ExportMeta
  chunks: ExportChunk[]
  chapters: ExportChapterInput[]
  bytesForChunk: BytesForChunk
  /** The chunks and bytes as the server knows them now; see useMp3Export. */
  fresh?: ExportSource['fresh']
  /** Duration of the audio an M4B would include; zero means none is generated. */
  readyMs: number
  rows: MarkRow[]
  /**
   * 'picker' chooses M4B, notes or both, then exports. 'buttons' is the
   * Audio Studio's: one Download M4B and one Download my notes, side by
   * side in the reader's own words.
   */
  layout?: 'picker' | 'buttons'
  /** In 'buttons', whether Download M4B is the state's primary action. */
  emphasis?: 'primary' | 'secondary'
}) {
  const t = useTranslations('export')
  const id = useId()
  const mp3 = useMp3Export({ meta, chunks, chapters, bytesForChunk, fresh })
  const [format, setFormat] = useNotesFormat()
  const [picked, setPicked] = useState<ExportOption | null>(null)
  const [notes, setNotes] = useState<'idle' | 'saving' | 'failed'>('idle')

  const avail = exportAvailability({ hasAudio: readyMs > 0, notes: rows.length })
  // The reader's pick while it is still possible; otherwise the first
  // option that is. Derived, not stored, so deleting the last note or the
  // audio moves the choice on without an effect.
  const firstAvailable = ORDER.find((o) => avail[o].available) ?? null
  const chosen = picked && avail[picked].available ? picked : firstAvailable
  const busy = notes === 'saving' || mp3.phase.kind === 'collecting'

  const run = async () => {
    if (!chosen || busy) return
    if (chosen === 'notes' || chosen === 'both') {
      setNotes('saving')
      try {
        await downloadNotes(rows, meta, format)
        setNotes('idle')
      } catch (err) {
        clientLog({
          level: 'error',
          event: 'notes.export.failed',
          format,
          err: { name: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) },
        })
        setNotes('failed')
        // Both stops here: an M4B arriving alone would read as the whole
        // export having worked.
        return
      }
    }
    if (chosen === 'mp3' || chosen === 'both') void mp3.start()
  }

  // The reason an option cannot be had is worked out here, not read from
  // avail: avail.reason is the English a lib test pins.
  const reasonFor = (o: ExportOption) =>
    o === 'mp3' || (o === 'both' && readyMs <= 0) ? t('needAudio') : t('needNotes')

  const options: { value: ExportOption; title: string; detail: string; aside?: string }[] = [
    {
      value: 'mp3',
      title: t('option.m4b.title'),
      detail: t('option.m4b.detail'),
      aside: readyMs > 0 ? formatMinutes(readyMs) : undefined,
    },
    {
      value: 'notes',
      title: t('option.notes.title'),
      detail: t('option.notes.detail'),
      aside: rows.length > 0 ? t('marks', { count: rows.length }) : undefined,
    },
    { value: 'both', title: t('option.both.title'), detail: t('option.both.detail') },
  ]

  const label =
    chosen === 'notes' ? t('exportNotes') : chosen === 'both' ? t('exportBoth') : t('exportM4b')

  const failure = mp3.phase.kind === 'failed' ? t(mp3.phase.reason === 'noAudio' ? 'noAudioHere' : 'exportFailed') : null

  if (layout === 'buttons') {
    const saveNotes = async () => {
      if (busy) return
      setNotes('saving')
      try {
        await downloadNotes(rows, meta, format)
        setNotes('idle')
      } catch (err) {
        clientLog({
          level: 'error',
          event: 'notes.export.failed',
          format,
          err: { name: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) },
        })
        setNotes('failed')
      }
    }
    const base =
      'press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control px-5 font-text text-[0.9375rem] font-semibold transition-[opacity,background-color] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
    const primary = `${base} bg-ink text-ground hover:opacity-90`
    const secondary = `${base} border border-rule-strong text-ink hover:bg-ground-sunk`
    return (
      <div className="flex flex-col gap-2">
        {mp3.phase.kind === 'collecting' ? (
          <p role="status" className="inline-flex h-11 items-center justify-center gap-2 font-text text-[0.9375rem] text-ink-soft">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            {t.rich('preparingM4b', {
              pct: Math.round((mp3.phase.done / Math.max(1, mp3.phase.total)) * 100),
              n: (chunks) => <span className="tnum">{chunks}</span>,
            })}
          </p>
        ) : mp3.phase.kind === 'confirm' ? (
          <div className="m-rise flex flex-col gap-2">
            <p role="status" className="text-sm leading-relaxed text-ink-soft">
              {t('partialBook')}
            </p>
            <button type="button" onClick={mp3.confirm} className={primary}>
              {t('downloadAnyway')}
            </button>
            <button type="button" onClick={mp3.cancel} className={secondary}>
              {t('cancel')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void mp3.start()}
            disabled={!avail.mp3.available || busy}
            className={emphasis === 'primary' ? primary : secondary}
          >
            <Download aria-hidden className="h-4 w-4" />
            {t('downloadM4b')}
            {readyMs > 0 ? <span className="font-normal tnum opacity-70"> · {formatMinutes(readyMs)}</span> : null}
          </button>
        )}
        <button
          type="button"
          onClick={() => void saveNotes()}
          disabled={!avail.notes.available || busy}
          className={secondary}
        >
          {notes === 'saving' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
          {notes === 'saving' ? t('preparingNotes') : t('downloadNotes')}
          {rows.length > 0 && notes !== 'saving' ? <span className="font-normal tnum opacity-70"> · {rows.length}</span> : null}
        </button>
        {notes === 'failed' ? (
          <p role="alert" className="text-xs text-ink-soft">
            {t('notesFailed')}
          </p>
        ) : null}
        {failure ? (
          <p role="alert" className="text-xs leading-relaxed text-ink-soft">
            {failure}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      <div role="radiogroup" aria-label={t('whatToExport')} className="flex flex-col gap-2">
        {options.map((o) => {
          const a = avail[o.value]
          const on = chosen === o.value
          return (
            <label
              key={o.value}
              className={`flex flex-col gap-0.5 rounded-control border px-3 py-2 font-text transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)] ${
                on ? 'border-ink' : 'border-rule'
              } ${a.available ? (busy ? 'cursor-default' : 'cursor-pointer hover:border-rule-strong') : 'cursor-not-allowed'}`}
            >
              <input
                type="radio"
                name={`${id}-export`}
                value={o.value}
                checked={on}
                disabled={!a.available || busy}
                onChange={() => setPicked(o.value)}
                aria-describedby={`${id}-${o.value}-detail`}
                className="sr-only"
              />
              <span className="flex items-center gap-2">
                <span className={`text-sm font-semibold ${a.available ? 'text-ink' : 'text-ink-faint'}`}>{o.title}</span>
                {a.available && o.aside ? <span className="text-xs text-ink-faint tnum">{o.aside}</span> : null}
                {/* A check as well as the border: the border alone would
                    leave the choice to a shade of grey. */}
                {on ? <Check aria-hidden className="ml-auto h-3.5 w-3.5 text-ink" /> : null}
              </span>
              <span id={`${id}-${o.value}-detail`} className="text-xs text-ink-soft">
                {a.available ? o.detail : reasonFor(o.value)}
              </span>
            </label>
          )
        })}
      </div>

      {chosen === 'notes' || chosen === 'both' ? (
        <div className="m-fade mt-3 flex items-center gap-3">
          <span className="font-text text-[0.8125rem] text-ink-faint">{t('notesAs')}</span>
          <NotesFormatChoice value={format} onChange={setFormat} disabled={busy} />
        </div>
      ) : null}

      <div className="mt-4">
        {mp3.phase.kind === 'collecting' ? (
          // role="status" so the progress is announced politely and has a
          // name tests and assistive tech can find.
          <p role="status" className="inline-flex h-9 items-center gap-2 font-text text-[0.9375rem] text-ink-soft">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            {t.rich('collecting', {
              done: mp3.phase.done,
              total: mp3.phase.total,
              n: (chunks) => <span className="tnum">{chunks}</span>,
            })}
          </p>
        ) : mp3.phase.kind === 'confirm' ? (
          <div className="m-rise flex flex-wrap items-center gap-x-4 gap-y-2">
            <p role="status" className="max-w-[48ch] text-sm leading-relaxed text-ink-soft">
              {t.rich('chunksPartial', {
                have: chunks.length - mp3.phase.plan.skippedChunkIds.length,
                total: chunks.length,
                n: (c) => <span className="tnum">{c}</span>,
              })}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={mp3.confirm}
                className="press inline-flex h-9 items-center rounded-control bg-ink px-3.5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                {t('exportAnyway')}
              </button>
              <button
                type="button"
                onClick={mp3.cancel}
                className="font-text text-[0.9375rem] text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors hover:text-ink"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void run()}
            disabled={!chosen || busy}
            className="press inline-flex h-9 items-center gap-2 rounded-control bg-ink px-4 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {notes === 'saving' ? (
              <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            ) : (
              <Download aria-hidden className="h-4 w-4" />
            )}
            {notes === 'saving' ? t('preparingNotes') : label}
            {chosen === 'mp3' && readyMs > 0 && notes !== 'saving' ? (
              <span className="font-normal tnum opacity-70"> · {formatMinutes(readyMs)}</span>
            ) : null}
          </button>
        )}
        {!chosen ? (
          <p className="mt-2 text-xs text-ink-soft">{t('nothingYet')}</p>
        ) : null}
        {notes === 'failed' ? (
          <p role="alert" className="mt-2 text-xs text-ink-soft">
            {t('notesFailedMarkdown')}
          </p>
        ) : null}
        {failure ? (
          <p role="alert" className="mt-2 max-w-[48ch] text-xs leading-relaxed text-ink-soft">
            {failure}
          </p>
        ) : null}
      </div>
    </div>
  )
}
