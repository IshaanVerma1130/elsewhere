'use client'

import { useMemo, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { ReaderPane } from '@/components/reader/ReaderPane'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import { FeatureSection } from '../FeatureSection'
import type { DemoStep } from '../useDemoLoop'
import { PRINTED_BLOCKS, PRINTED_CHAPTER, PRINTED_CHUNKS } from '../fixtures/printed'

const CHAPTERS = [PRINTED_CHAPTER]
const BLOCKS = new Map([[PRINTED_CHAPTER.id, PRINTED_BLOCKS]])

/**
 * "Footnotes, maths and tables, as printed": a page of Euclid through the
 * reader's own ReaderPane, with no player behind it. The footnote is the
 * real BookNote, the formula the real MathView drawing the book's MathML,
 * and the table the real TableBlock.
 *
 * The loop presses the footnote's marker, as a reader would, and presses
 * it again to close (BookNote toggles). Opening is the component's own
 * state, so a click is the only way in. Inside the stage the note is
 * portalled into the stage and kept to its box (see NotePopover), so it
 * never lands over this section's copy; it closes itself if the page
 * scrolls, and is closed here when the loop stops (an unmount takes it
 * with the tree).
 */
export function AsPrinted() {
  const t = useTranslations('landing')
  const box = useRef<HTMLDivElement | null>(null)

  const steps = useMemo<DemoStep[]>(() => {
    const marker = () => box.current?.querySelector<HTMLButtonElement>('[data-book-note]') ?? null
    const close = () => {
      const m = marker()
      if (m?.getAttribute('aria-expanded') === 'true') m.click()
    }
    return [
      {
        run(signal) {
          close()
          signal.addEventListener('abort', close, { once: true })
        },
        holdMs: 1400,
      },
      { run: () => marker()?.click(), holdMs: 3600 },
      { run: close, holdMs: 1600 },
    ]
  }, [])

  return (
    <FeatureSection
      id="as-printed"
      title={t('features.asPrinted.title')}
      lines={
        <>
          <p>{t('features.asPrinted.line1')}</p>
          <p>{t('features.asPrinted.line2')}</p>
          <p>{t('features.asPrinted.line3')}</p>
        </>
      }
      steps={steps}
      cta
      demo={
        <div ref={box}>
          <ReaderStage theme="light" height="26rem" label={t('features.asPrinted.example')}>
            <div className="px-6 py-10 sm:px-10">
              <ReaderPane chapters={CHAPTERS} chunks={PRINTED_CHUNKS} blocksByChapter={BLOCKS} zoomImages={false} />
            </div>
          </ReaderStage>
        </div>
      }
    />
  )
}
