'use client'

import { useTranslations } from 'next-intl'
import { ExportSection } from '@/components/export/ExportSection'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import {
  SAMPLE_AUTHOR,
  SAMPLE_CHAPTER_TITLES,
  SAMPLE_CHUNKS,
  SAMPLE_TITLE,
} from '../fixtures/sample-tale'
import { planExport, type BytesForChunk, type ExportChapterInput, type ExportChunk } from '@/lib/audio/export'
import type { ExportMeta } from '@/lib/audio/export'
import type { MarkRow } from '@/lib/reader/marks-index'
import { FeatureSection } from '../FeatureSection'

const META: ExportMeta = { title: SAMPLE_TITLE, author: SAMPLE_AUTHOR }

// The sample's own narration, so the stub book is the real file's shape.
const CHAPTERS: ExportChapterInput[] = SAMPLE_CHAPTER_TITLES.map((title, i) => ({ chapterId: `c${i}`, title }))
const CHUNKS: ExportChunk[] = SAMPLE_CHUNKS.map(([chapter, ms], i) => ({
  chunkId: `k${i}`,
  chapterId: `c${chapter}`,
  durationMs: ms,
}))

/**
 * The chapter markers the export would write, from the same planExport the
 * real export runs. Sizes are a stand-in (about 16 bytes a millisecond, a
 * 128 kbps stream) because only the times are shown.
 */
const PLAN = planExport({
  chunks: CHUNKS,
  chapters: CHAPTERS,
  sizes: new Map(CHUNKS.map((c) => [c.chunkId, Math.round(c.durationMs * 16)])),
})

/** One highlight, so "Download my notes" shows as it does for a book with marks. */
const ROWS: MarkRow[] = [
  {
    id: 'demo-mark',
    chunkIndex: 1,
    start: 0,
    chapterTitle: SAMPLE_CHAPTER_TITLES[0],
    text: '',
    note: null,
    colour: 'yellow',
    style: 'highlight',
  },
]

/** Nothing is fetched in the demo; the buttons are also inert (see below). */
const NO_BYTES: BytesForChunk = async () => null

/** 7536 ms -> "0:07"; 3,600 s and over -> "1:02:03". */
function clock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * "Take it anywhere". Above, the Studio's real Export buttons (ExportSection,
 * 'buttons' layout) holding a stub of the sample book; below, the chapters
 * as an audiobook player lists them, taken from the same chapter data the file
 * carries. A static section: the buttons sit under `inert`, so they cannot
 * be pressed, focused or announced as live controls, and nothing is saved
 * or fetched. (ExportSection keeps its export machinery internal, so
 * inertness is the injection point rather than a new prop.)
 */
export function TakeItAnywhere() {
  const t = useTranslations('landing')
  return (
    <FeatureSection
      id="take-it-anywhere"
      title={t('features.takeItAnywhere.title')}
      flip
      lines={
        <>
          <p>
            {t('features.takeItAnywhere.line1')}
          </p>
          <p className="mt-4">
            {t('features.takeItAnywhere.line2')}
          </p>
        </>
      }
      demo={
        // Stacked, not side by side: in half the column the buttons wrapped
        // "Download MP3 · 10 min" onto three lines. Full width they sit on
        // one line each, as in the Studio, and the stage grows to fit them.
        <div className="grid grid-cols-1 gap-6">
          <ReaderStage theme="warm" height="auto" label={t('features.takeItAnywhere.exportLabel')}>
            <div className="flex flex-col gap-4 px-5 py-6">
              <p className="font-band text-sm font-semibold text-ink">
                {META.title}
                <span className="block text-xs font-normal text-ink-soft">{META.author}</span>
              </p>
              <div inert aria-hidden="true">
                <ExportSection
                  meta={META}
                  chunks={[]}
                  chapters={CHAPTERS}
                  bytesForChunk={NO_BYTES}
                  readyMs={PLAN.totalMs}
                  rows={ROWS}
                  layout="buttons"
                />
              </div>
            </div>
          </ReaderStage>
          <div className="border border-rule bg-ground-sunk p-4 sm:p-5">
            <p className="font-band text-sm font-semibold text-ink">{t('features.takeItAnywhere.chapters')}</p>
            <ol className="mt-3 divide-y divide-rule">
              {PLAN.chapters.map((c, i) => (
                <li key={c.startMs} className="flex items-baseline gap-3 py-2.5 font-band text-sm text-ink">
                  <span className="w-5 shrink-0 text-ink-faint tnum">{i + 1}</span>
                  <span className="min-w-0 flex-1">{c.title}</span>
                  <span className="shrink-0 text-ink-soft tnum">
                    {clock(c.startMs)}
                    <span className="sr-only">{t('features.takeItAnywhere.to')}</span>
                    <span aria-hidden> – </span>
                    {clock(c.endMs)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      }
    />
  )
}
