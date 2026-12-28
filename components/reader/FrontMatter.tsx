'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { Sheet } from '@/components/chrome/Sheet'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useRunStore } from '@/stores/runStore'
import { ReaderPane, type ReaderBlock, type ReaderChapter, type ReaderChunk } from './ReaderPane'

/**
 * The cover, title page, copyright page and contents list - present, and
 * out of the way.
 *
 * The book opens on its first real page, because nobody starts a book at
 * the publisher's series blurb. But this is still part of the file the
 * reader uploaded, and hiding it outright would be deciding on their behalf
 * that they can never look at it. So it is one row in Contents, "Opening
 * pages", that opens these pages in a sheet over the book.
 *
 * One way in for every view. Scroll, Pages and a spread all reach it from
 * Contents: an inline button above the text could not follow the reader
 * into Pages, which hides everything above the text to keep the spread its
 * room, and a way in that exists in one view is a book that is different
 * in another.
 *
 * Never narrated. These chunks are not on the timeline, do not count toward
 * progress, and are never sent to the TTS - so this is a reading surface
 * only, with no highlight and no play control, and generation cannot spend
 * the reader's compute on a copyright notice.
 */
export function FrontMatter({
  chapters,
  chunks,
  blocksByChapter,
  bookId,
  narrationEndId,
}: {
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  blocksByChapter?: Map<string, ReaderBlock[]>
  /** With `narrationEndId`, lets a chapter here be taken into the narrated book. */
  bookId?: string
  /** The last chapter narration reaches today; null when there is none. */
  narrationEndId?: string | null
}) {
  const t = useTranslations('reader')
  // A single chapter has nothing to choose between, so it opens as it always did; with several, each opens on request.
  const [shown, setShown] = useState<string | null>(chapters.length === 1 ? chapters[0].id : null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // A reload would drop the run that is making the audio.
  const generating = useRunStore((s) => s.bookId === bookId && s.phase === 'generating')
  const narrateFrom = async (chapterId: string) => {
    if (!bookId || !narrationEndId) return
    setSaving(true)
    setFailed(false)
    try {
      const res = await fetch(`/api/books/${bookId}/narration`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from: chapterId, to: narrationEndId }),
      })
      if (!res.ok) throw new Error(String(res.status))
      window.location.reload()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  // The portal's target is the document: nothing to portal to on the server.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const open = useReaderChrome((s) => s.panel === 'opening')
  const close = useReaderChrome((s) => s.close)
  if (chapters.length === 0 || !mounted) return null

  // Outside the inline wrapper, which Pages hides with display: none - that
  // takes a dialog's top layer with it. Inside the reading root it still
  // has the reader's own face and size.
  return createPortal(
    <Sheet open={open} onClose={() => useReaderChrome.getState().panel === 'opening' && close()} title={t('frontMatter.title')} anchor="left">
      {open ? (
        <>
          {/* Said once, here, rather than left for the reader to work out
              from a page of boilerplate that never starts playing. */}
          <p className="mb-6 font-text text-sm italic text-ink-faint">{t('frontMatter.notNarrated')}</p>
          {/* One row a chapter, opened on request: a copyright page and a
              contents list are not one run of text, and a row says which is
              which before any of it is read. */}
          <ul className="flex flex-col gap-1">
            {chapters.map((chapter) => {
              const expanded = shown === chapter.id
              return (
                <li key={chapter.id} className="border-b border-rule-strong/40 pb-1">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setShown(expanded ? null : chapter.id)}
                    className="press flex w-full items-center justify-between gap-2 rounded-control px-2 py-2 text-left font-text text-[15px] font-semibold text-ink hover:bg-ground-active/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                  >
                    <span>{chapter.title}</span>
                    <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                  </button>
                  {expanded ? (
                    <div className="px-2 pb-3 pt-2">
                      {bookId && narrationEndId ? (
                        <button
                          type="button"
                          disabled={saving || generating}
                          onClick={() => narrateFrom(chapter.id)}
                          className="press mb-4 inline-flex h-10 items-center rounded-control border border-rule-strong px-4 font-text text-[14px] font-semibold text-ink hover:bg-ground-sunk disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                        >
                          {t('frontMatter.narrateFrom')}
                        </button>
                      ) : null}
                      {generating ? (
                        <p role="status" className="mb-3 font-text text-sm text-ink-soft">
                          {t('frontMatter.narrateBusy')}
                        </p>
                      ) : null}
                      {failed ? (
                        <p role="alert" className="mb-3 font-text text-sm text-ink">
                          {t('frontMatter.narrateFailed')}
                        </p>
                      ) : null}
                      <ReaderPane
                        chapters={[chapter]}
                        chunks={chunks.filter((c) => c.chapterId === chapter.id)}
                        blocksByChapter={blocksByChapter}
                        flat
                      />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </>
      ) : null}
    </Sheet>,
    document.getElementById('reading-root') ?? document.body,
  )
}
