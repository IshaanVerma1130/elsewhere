'use client'

import { useMemo, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { MarksIndex } from '@/components/reader/MarksIndex'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useListenFrom } from '@/hooks/useListenFrom'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { glideToElement, glideToRange } from '@/lib/reader/glide'
import { htmlChunkRange } from '@/lib/reader/html-chapters'
import { useMarksStore } from '@/stores/marksStore'
import type { MarkRow } from '@/lib/reader/marks-index'
import { downloadNotes } from '@/lib/export/notes-download'
import { NotesFormatChoice, useNotesFormat } from '@/components/export/NotesFormatChoice'
import { clientLog } from '@/lib/log/client'
import { useNotesRows } from '@/hooks/useNotesRows'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import type { ExportMeta } from '@/lib/audio/export'

const EMPTY_ENTRIES: never[] = []
const FLASH_MS = 1600

/** How many marks the book holds, for the bar's and the menu's count. */
export function useNotesCount(starts: ChapterStart[]): number {
  return useNotesRows(starts).length
}

/**
 * Everything the reader has marked, one tap from the bar or the menu: jump
 * to a mark, listen from it, or download them all. Always reachable, even
 * before the first mark - empty, it teaches the gesture instead.
 */
export function NotesPanel({ starts, meta }: { starts: ChapterStart[]; meta: ExportMeta }) {
  const t = useTranslations('reader')
  const open = useReaderChrome((s) => s.panel === 'notes')
  const close = useReaderChrome((s) => s.close)
  const setFollowing = useReaderStore((s) => s.setFollowing)
  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const listenFrom = useListenFrom(timeline)

  const rows = useNotesRows(starts)
  const playable = useMemo(
    () => new Set(timeline.slots.filter((s) => s.generated).map((s) => s.chunkIndex)),
    [timeline],
  )

  // Always there, even before the first mark: it was absent until then,
  // which left marking with no way in and nothing to say it exists. Empty,
  // the sheet teaches the gesture instead.

  const jump = (row: MarkRow) => {
    close()
    // Exactly what the contents list does: the reader chose a place, so the
    // narration must not drag them back.
    setFollowing(false)
    // A mark wholly covered by a later one has no span of its own, so the
    // passage it sits in is the fallback - closing the sheet onto nothing
    // reads as a broken button.
    const el =
      document.querySelector<HTMLElement>(`[data-mark="${CSS.escape(row.id)}"]`) ??
      document.getElementById(`chunk-${row.chunkIndex}`)
    if (!el) {
      // A mark in a chapter shown in the book's own markup is painted, not
      // an element: glide to its words.
      const mark = useMarksStore.getState().marks.find((m) => m.id === row.id)
      const range = mark ? htmlChunkRange(mark.chunkId, mark.start, mark.end) : null
      if (range) glideToRange(range)
      return
    }
    // The same glide the narration uses, landing on the reading line -
    // not an instant jump that leaves the eye to find where it went.
    // The ring comes up once the page has arrived; flashed at the click it
    // had faded by the time the passage reached the reading line.
    glideToElement(el, undefined, () => {
      el.setAttribute('data-flash', '')
      window.setTimeout(() => el.removeAttribute('data-flash'), FLASH_MS)
    })
  }

  const listen = (row: MarkRow) => {
    close()
    // Plays on from the mark; it does not stop at the mark's end (spec 3.2).
    listenFrom(row.chunkIndex, row.start)
  }

  const [format, setFormat] = useNotesFormat()
  const [saving, setSaving] = useState<'idle' | 'saving' | 'failed'>('idle')
  const exportNotes = async () => {
    // Guarded, not only disabled: a double press lands before the render.
    if (saving === 'saving') return
    setSaving('saving')
    try {
      await downloadNotes(rows, meta, format)
      setSaving('idle')
    } catch (err) {
      clientLog({
        level: 'error',
        event: 'notes.export.failed',
        format,
        err: { name: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) },
      })
      setSaving('failed')
    }
  }

  return (
    <Sheet open={open} onClose={close} title={rows.length ? t('notes.titleCount', { count: rows.length }) : t('notes.title')} anchor="left">
      <div>
      {rows.length === 0 ? (
        <div>
          <p className="font-text text-sm font-semibold text-ink">{t('notes.emptyTitle')}</p>
          <p className="mt-2 max-w-[40ch] text-[15px] leading-relaxed text-ink-soft">
            {t('notes.emptyBody')}
          </p>
        </div>
      ) : (
        <>
          <div className="mb-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void exportNotes()}
                disabled={saving === 'saving'}
                className="press inline-flex h-8 items-center gap-2 rounded-control border border-rule px-3 font-text text-[13px] text-ink hover:border-rule-strong hover:bg-ground-sunk disabled:cursor-default disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
              >
                {saving === 'saving' ? (
                  <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download aria-hidden className="h-3.5 w-3.5" />
                )}
                {saving === 'saving' ? t('notes.preparing') : t('notes.download')}
              </button>
              <NotesFormatChoice value={format} onChange={setFormat} disabled={saving === 'saving'} />
            </div>
            {saving === 'failed' ? (
              <p role="alert" className="mt-2 text-xs text-ink-soft">
                {t('notes.failed')}
              </p>
            ) : null}
          </div>
          <MarksIndex rows={rows} playable={playable} onJump={jump} onListen={listen} />
        </>
      )}
      </div>
    </Sheet>
  )
}
