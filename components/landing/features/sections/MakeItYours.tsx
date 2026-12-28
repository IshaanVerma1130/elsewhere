'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslations } from 'next-intl'
import type { Theme } from '@/lib/theme'
import type { SampleBundle } from '@/lib/sample'
import { DEFAULT_READING, readingVars } from '@/lib/reading-settings'
import { ReaderPane } from '@/components/reader/ReaderPane'
import { SettingsPanel } from '@/components/reader/chrome/SettingsPanel'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import { useReaderChrome } from '@/stores/readerChromeStore'
import type { ReaderView } from '@/stores/readerViewStore'
import { FeatureSection } from '../FeatureSection'
import type { DemoStep } from '../useDemoLoop'

/** The tale the page is cut from, and how far into it: its title and first passage. */
const CHAPTER = 'c1'
const UNTIL = 953

/**
 * Ids and indexes of this page's own. ReaderPane writes `chapter-<index>`
 * and `chunk-<index>` into the DOM, and the hero shows the same tale: with
 * the sample's own numbers the page would carry each id twice, and anything
 * finding a passage by id would find whichever came first. As in
 * HighlightsNotes, in a range of its own.
 */
const PREFIX = 'landing-yours-'
const INDEX_FROM = 9200

/** The page's type before the panel touches it: the reader's defaults. */
const START = readingVars(DEFAULT_READING)

/** Nothing is ever saved from the landing page. */
const saveNothing = async () => {}

/** Waits, or gives up early when the loop stops. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

/**
 * "Make the page yours": the reader's real Aa panel restyling a page of
 * the sample, inside a stage of its own.
 *
 * The panel is SettingsPanel itself, handed everything it would otherwise
 * reach outside itself for: its saves go nowhere, its theme tiles theme
 * only this stage, its type settings are written onto this stage's page
 * rather than `#reading-root`, its View row switches a local value, and
 * its sheet is drawn in place (non-modal), so it pins to the stage and
 * neither takes focus nor makes the landing page inert.
 *
 * The page is the real ReaderPane with no player behind it: nothing to
 * jump to, nothing narrated, nothing underlined.
 *
 * Open and closed still come from useReaderChrome, the store the reader's
 * bar uses. Nothing else on the landing page reads it (the hero has no
 * reader chrome), so opening it here holds nothing open elsewhere; it is
 * closed whenever the loop stops and when this section goes.
 *
 * The loop: open the panel, choose Warm, enlarge the type two steps, then
 * close and put everything back. Pages is not shown moving: a spread fixes
 * itself to the window and freezes the document's scroll (see HeroStage),
 * so it is named in the copy instead.
 */
export function MakeItYours({ sample }: { sample: SampleBundle }) {
  const t = useTranslations('landing')
  const [theme, setTheme] = useState<Theme>('light')
  const [readerView, setReaderView] = useState<ReaderView>('scroll')
  // Bumped to put the panel's own state (the type size) back to the start.
  const [round, setRound] = useState(0)
  const page = useRef<HTMLDivElement | null>(null)
  const box = useRef<HTMLDivElement | null>(null)

  const chapters = useMemo(
    () => sample.chapters.filter((c) => c.id === CHAPTER).map((c) => ({ ...c, id: PREFIX + c.id, index: INDEX_FROM })),
    [sample.chapters],
  )
  const chunks = useMemo(
    () =>
      sample.chunks
        .filter((c) => c.chapterId === CHAPTER && (c.charEnd ?? 0) <= UNTIL)
        .map((c, i) => ({ ...c, id: PREFIX + c.id, chapterId: PREFIX + c.chapterId, index: INDEX_FROM + i })),
    [sample.chunks],
  )
  // Offsets are into the chapter's text, which is unchanged: only the key moves.
  const blocks = useMemo(
    () => new Map([[PREFIX + CHAPTER, (sample.blocks[CHAPTER] ?? []).filter((b) => b.end <= UNTIL)]]),
    [sample.blocks],
  )

  useEffect(() => () => closeSettings(), [])

  const steps = useMemo<DemoStep[]>(() => {
    // The panel's real buttons, pressed as a reader would.
    const press = (selector: string) => box.current?.querySelector<HTMLButtonElement>(selector)?.click()
    const reset = () => {
      closeSettings()
      setTheme('light')
      setReaderView('scroll')
      setRound((r) => r + 1)
      const el = page.current
      if (el) for (const [k, v] of Object.entries(START)) el.style.setProperty(k, v)
    }
    return [
      {
        run(signal) {
          reset()
          signal.addEventListener('abort', reset, { once: true })
        },
        holdMs: 1200,
      },
      { run: () => useReaderChrome.getState().open('settings'), holdMs: 1400 },
      { run: () => press('[data-demo="ground-warm"]'), holdMs: 1600 },
      {
        async run(signal) {
          press('[data-demo="larger-text"]')
          // One press, one step: the second must land after the first re-renders.
          await pause(350, signal)
          if (!signal.aborted) press('[data-demo="larger-text"]')
        },
        holdMs: 1800,
      },
      { run: reset, holdMs: 1200 },
    ]
  }, [])

  return (
    <FeatureSection
      id="make-it-yours"
      title={t('features.makeItYours.title')}
      lines={
        <p>
          {t('features.makeItYours.line')}
        </p>
      }
      steps={steps}
      cta
      demo={
        <div ref={box}>
          <ReaderStage theme={theme} height="38rem" label={t('features.makeItYours.stage')}>
            <div
              ref={page}
              className="px-6 py-10 sm:px-10"
              style={START as CSSProperties}
            >
              <ReaderPane chapters={chapters} chunks={chunks} blocksByChapter={blocks} zoomImages={false} />
            </div>
            <SettingsPanel
              key={round}
              initial={DEFAULT_READING}
              persist={saveNothing}
              theme={theme}
              themeTarget={setTheme}
              readingRoot={page}
              readerView={readerView}
              onReaderView={setReaderView}
              modal={false}
            />
          </ReaderStage>
        </div>
      }
    />
  )
}

function closeSettings() {
  const chrome = useReaderChrome.getState()
  if (chrome.panel === 'settings') chrome.close()
}
