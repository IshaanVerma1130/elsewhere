'use client'

import { Tour } from '@/components/tour/Tour'
import { useEffect, useId, useState, type RefObject } from 'react'
import { UpgradeFormatting } from '@/components/book/UpgradeFormatting'
import { ChevronLeft, Settings2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  DEFAULT_READING,
  READING_FACES,
  READING_LEADINGS,
  READING_MARGINS,
  READING_SIZES,
  readingVars,
  type ReadingSettings,
} from '@/lib/reading-settings'
import { CHOICES, useTheme } from '@/components/chrome/ThemeToggle'
import { Sheet } from '@/components/chrome/Sheet'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView, type ReaderView } from '@/stores/readerViewStore'
import type { Theme } from '@/lib/theme'

type Size = keyof typeof READING_SIZES
const SIZES = Object.keys(READING_SIZES) as Size[]

// Named for what they are to a reader, and each drawn in its own face so the
// choice can be seen.
const FACES: Record<ReadingSettings['face'], { label: string; family: string }> = {
  literata: { label: 'Literata', family: 'var(--font-literata), Georgia, serif' },
  hyperlegible: { label: 'Hyperlegible', family: 'var(--font-hyperlegible), var(--font-archivo), sans-serif' },
  'source-serif': { label: 'Source Serif', family: 'var(--font-source-serif), var(--font-literata), Georgia, serif' },
  archivo: { label: 'Archivo', family: 'var(--font-archivo), sans-serif' },
}

/**
 * Applied straight onto the reading root (`#reading-root` unless the caller
 * names another): no re-render, no flash while the save is in flight.
 */
function write(s: ReadingSettings, target?: RefObject<HTMLElement | null>) {
  const root = target ? target.current : document.getElementById('reading-root')
  if (!root) return
  for (const [k, v] of Object.entries(readingVars(s))) root.style.setProperty(k, v)
}

/** Today's save: the whole object to the account. Throws when it did not land. */
async function putReading(s: ReadingSettings): Promise<void> {
  const res = await fetch('/api/settings/reading', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(s),
  })
  if (!res.ok) throw new Error(`reading settings not saved: ${res.status}`)
}

const GROUP_LABEL = 'mb-1.5 mt-4 font-text text-[13px] font-semibold text-ink-soft'

/** A segmented row of native radios: one checked choice, shown by fill and weight, not colour alone. */
function Segmented<K extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  stacked = false,
}: {
  legend: string
  name: string
  value: K
  options: { value: K; label: string; family?: string }[]
  onChange: (v: K) => void
  /** Label above the choices, for a row with more choices than fit beside it. */
  stacked?: boolean
}) {
  return (
    <fieldset
      className={stacked ? 'flex flex-col gap-2 px-3 py-2.5' : 'flex items-center justify-between gap-3 px-3 py-2'}
    >
      <legend className="sr-only">{legend}</legend>
      <span aria-hidden className="shrink-0 font-text text-[13px] text-ink">
        {legend}
      </span>
      <div className={`flex flex-wrap gap-1 ${stacked ? '' : 'justify-end'}`}>
        {options.map((opt) => (
          <label
            key={opt.value}
            style={opt.family ? { fontFamily: opt.family } : undefined}
            className="flex h-8 cursor-pointer items-center justify-center rounded-control border border-rule px-2.5 text-center font-text text-xs text-ink-soft transition-[background-color,color] duration-200 ease-[var(--ease-out)] hover:text-ink active:scale-[0.97] has-[:checked]:border-ink has-[:checked]:bg-ink has-[:checked]:font-semibold has-[:checked]:text-ground has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]"
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={value === opt.value}
              onChange={() => onChange(opt.value)}
              className="sr-only"
            />
            {opt.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** A native checkbox drawn as a switch: announced as on/off, toggled by space, never colour alone. */
function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 font-text text-[13px] text-ink has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[-2px] has-[:focus-visible]:outline-[var(--focus)]">
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative h-5 w-9 shrink-0 rounded-full border border-rule-strong transition-[background-color] duration-200 ease-[var(--ease-out)] after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-ink-soft after:transition-[translate,background-color] after:duration-200 after:ease-[var(--ease-out)] peer-checked:bg-ink peer-checked:after:translate-x-4 peer-checked:after:bg-ground"
      />
    </label>
  )
}

const GROUP = 'divide-y divide-rule rounded-control border border-rule bg-ground-sunk/40'

/** What the reader's keys do, listed once, at the foot of Customise. */
const SHORTCUTS: [string[], string][] = [
  [['Space'], 'playPause'],
  [['←', '→'], 'sentence'],
  [['[', ']'], 'chapter'],
  [['Esc'], 'menu'],
]

/** In Pages the plain arrows turn the page, and Shift moves by sentence. */
const PAGES_SHORTCUTS: [string[], string][] = [
  [['Space'], 'playPause'],
  [['←', '→'], 'page'],
  [['Shift ←', 'Shift →'], 'sentence'],
  [['[', ']'], 'chapter'],
  [['Esc'], 'menu'],
]

/**
 * Themes & settings - the reader's Aa. The face of it is what changes most
 * often (size and the page's colour); everything finer is one level down,
 * behind Customise, as Apple Books has it.
 *
 * Every save sends the whole settings object, so a change to one setting
 * can never reset another the server already holds.
 *
 * The landing page shows this same panel restyling a sample page in a
 * stage (components/landing/features/sections/MakeItYours.tsx). There it
 * must save nothing and leave the visitor's own theme and view alone, so
 * everything the panel reaches outside itself can be handed in: where a
 * save goes, which theme it shows and changes, which element it restyles,
 * which view it switches, and whether its sheet is modal. Each defaults to
 * what the reader does.
 */
export function SettingsPanel({
  initial,
  upgradeBookId,
  tour = false,
  persist = putReading,
  theme: themeProp,
  themeTarget,
  readingRoot,
  readerView: readerViewProp,
  onReaderView,
  modal = true,
}: {
  initial: ReadingSettings
  upgradeBookId?: string
  /** This account has not been shown round this panel yet. */
  tour?: boolean
  /** Saves a change; rejects when it did not land, and the change is undone. Default: PUT /api/settings/reading. */
  persist?: (s: ReadingSettings) => Promise<void>
  /** The theme the tiles show as chosen. Default: the document's (useTheme). */
  theme?: Theme
  /** Where a theme tile's choice goes. Default: useTheme's `choose`, the whole site. */
  themeTarget?: (t: Theme) => void
  /** The element the reading variables are written onto. Default: `#reading-root`. */
  readingRoot?: RefObject<HTMLElement | null>
  /** The view the View row shows. Default: the reader's (useReaderView). */
  readerView?: ReaderView
  /** Where the View row's choice goes. Default: useReaderView's `setView`. */
  onReaderView?: (v: ReaderView) => void
  /** False draws the sheet in place, not in the top layer: see Sheet's `modal`. */
  modal?: boolean
}) {
  const t = useTranslations('reader')
  const tChrome = useTranslations('chrome')
  const open = useReaderChrome((s) => s.panel === 'settings')
  const close = useReaderChrome((s) => s.close)
  const [view, setView] = useState<'themes' | 'customise'>('themes')
  const [settings, setSettings] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [docTheme, chooseDoc] = useTheme()
  const theme = themeProp ?? docTheme
  const choose = themeTarget ?? chooseDoc
  const setWordHighlight = useReaderStore((s) => s.setWordHighlight)
  const storeView = useReaderView((s) => s.view)
  const setStoreView = useReaderView((s) => s.setView)
  const readerView = readerViewProp ?? storeView
  const setReaderView = onReaderView ?? setStoreView
  const pagesShowing = useReaderView((s) => s.pages)
  const layout = useReaderView((s) => s.layout)
  const setLayout = useReaderView((s) => s.setLayout)
  // From md up Pages can be one page or a spread, so the choice is three.
  // A screen without touch has the spread and nothing smaller.
  const [wide, setWide] = useState(false)
  const [touch, setTouch] = useState(false)
  useEffect(() => {
    const w = window.matchMedia('(min-width: 768px)')
    const t = window.matchMedia('(pointer: coarse)')
    const sync = () => {
      setWide(w.matches)
      setTouch(t.matches)
    }
    sync()
    w.addEventListener('change', sync)
    t.addEventListener('change', sync)
    return () => {
      w.removeEventListener('change', sync)
      t.removeEventListener('change', sync)
    }
  }, [])
  const threeViews = wide && touch && !onReaderView
  const id = useId()

  // The reader that paints the spoken word lives in another tree; hand it
  // the saved choice once, then keep it in step in `apply`.
  useEffect(() => {
    setWordHighlight(initial.wordHighlight)
  }, [initial.wordHighlight, setWordHighlight])

  const apply = async (next: ReadingSettings) => {
    const prev = settings
    setSettings(next)
    write(next, readingRoot)
    setWordHighlight(next.wordHighlight)
    setError(null)
    const saved = await persist(next).then(
      () => true,
      () => false,
    )
    if (!saved) {
      setSettings(prev)
      write(prev, readingRoot)
      setWordHighlight(prev.wordHighlight)
      setError(t('settings.saveFailed'))
    }
  }

  const step = (dir: 1 | -1) => {
    const at = SIZES.indexOf(settings.size)
    const to = SIZES[Math.min(SIZES.length - 1, Math.max(0, at + dir))]
    if (to !== settings.size) void apply({ ...settings, size: to })
  }

  const onClose = () => {
    close()
    setView('themes')
  }

  const roundBtn =
    'press grid h-10 place-items-center rounded-control bg-ground-sunk font-text text-ink transition-colors hover:bg-ground-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:opacity-40'

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={view === 'themes' ? t('settings.themesTitle') : t('settings.customise')}
      anchor="right"
      modal={modal}
    >
      <div>
        {view === 'themes' ? (
          <>
            <div className="flex items-center gap-2">
              <div data-tour="themes-size" className="flex flex-1 overflow-hidden rounded-control bg-ground-sunk">
                <button
                  type="button"
                  aria-label={t('settings.smaller')}
                  disabled={settings.size === SIZES[0]}
                  onClick={() => step(-1)}
                  className={`${roundBtn} flex-1 rounded-none text-sm`}
                >
                  A
                </button>
                <span aria-hidden className="my-2 w-px bg-rule" />
                <button
                  type="button"
                  aria-label={t('settings.larger')}
                  data-demo="larger-text"
                  disabled={settings.size === SIZES[SIZES.length - 1]}
                  onClick={() => step(1)}
                  className={`${roundBtn} flex-1 rounded-none text-lg`}
                >
                  A
                </button>
              </div>
            </div>

            <div role="radiogroup" aria-label={t('settings.theme')} data-tour="themes-tiles" className="mt-3 grid grid-cols-3 gap-2">
              {CHOICES.map(({ value, ground, ink, edge }) => {
                const label = tChrome(`theme.grounds.${value}`)
                const on = theme === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={label}
                    data-demo={`ground-${value}`}
                    onClick={() => choose(value)}
                    style={{ background: ground, color: ink, borderColor: edge }}
                    className={`press relative flex h-20 flex-col items-center justify-center gap-0.5 rounded-control border transition-shadow duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] ${
                      on ? 'shadow-[0_0_0_2px_var(--ground),0_0_0_4px_var(--ink)]' : ''
                    }`}
                  >
                    <span aria-hidden className="font-text text-2xl leading-none">
                      Aa
                    </span>
                    <span aria-hidden className="font-text text-xs">
                      {label}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Pages is one page or a spread from md up, and one page on a
                phone. For this book only; the default for every book is in Settings. */}
            <div data-tour="themes-view" className={`${GROUP} mt-3`}>
              {threeViews ? (
                <Segmented
                  legend={t('settings.view')}
                  name={`${id}-view`}
                  value={readerView === 'scroll' ? 'scroll' : layout}
                  onChange={(v: 'scroll' | 'single' | 'double') => {
                    if (v !== 'scroll') setLayout(v)
                    setReaderView(v === 'scroll' ? 'scroll' : 'pages')
                  }}
                  options={[
                    { value: 'scroll', label: t('settings.scroll') },
                    { value: 'single', label: t('settings.page') },
                    { value: 'double', label: t('settings.spread') },
                  ]}
                />
              ) : (
                <Segmented
                  legend={t('settings.view')}
                  name={`${id}-view`}
                  value={readerView}
                  onChange={(v) => {
                    // Pages on a narrow touch screen is the single page: keep it when the screen turns wide.
                    if (v === 'pages' && touch && !wide) setLayout('single')
                    setReaderView(v)
                  }}
                  options={[
                    { value: 'scroll', label: t('settings.scroll') },
                    { value: 'pages', label: wide && !onReaderView ? t('settings.spread') : t('settings.pages') },
                  ]}
                />
              )}
            </div>

            <button
              type="button"
              onClick={() => setView('customise')}
              data-tour="themes-customise"
              className="press mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-control bg-ground-sunk font-text text-[13px] font-semibold text-ink transition-colors hover:bg-ground-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              <Settings2 aria-hidden className="h-4 w-4" />
              {t('settings.customise')}
            </button>

            {upgradeBookId ? (
              <section className="mt-5 border-t border-rule pt-4">
                <h3 className="mb-2 font-text text-[15px] font-semibold text-ink">{t('settings.formatting')}</h3>
                <UpgradeFormatting bookId={upgradeBookId} />
              </section>
            ) : null}

            <Tour name="themes" pending={tour} active={open} inSheet />
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setView('themes')}
              aria-label={t('settings.backToThemes')}
              className="press -ml-1 inline-flex h-8 items-center gap-1 rounded-control px-2 font-text text-xs text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
            >
              <ChevronLeft aria-hidden className="h-4 w-4" />
              {t('settings.themes')}
            </button>

            <p className={GROUP_LABEL}>{t('settings.text')}</p>
            <div className={GROUP}>
              <Segmented
                legend={t('settings.font')}
                stacked
                name={`${id}-face`}
                value={settings.face}
                onChange={(v) => void apply({ ...settings, face: v })}
                options={READING_FACES.map((f) => ({ value: f, label: FACES[f].label, family: FACES[f].family }))}
              />
              <Switch label={t('settings.bold')} checked={settings.bold} onChange={(v) => void apply({ ...settings, bold: v })} />
            </div>

            <p className={GROUP_LABEL}>{t('settings.layout')}</p>
            <div className={GROUP}>
              <Segmented
                legend={t('settings.lineSpacing')}
                name={`${id}-leading`}
                value={settings.leading}
                onChange={(v) => void apply({ ...settings, leading: v })}
                options={(Object.keys(READING_LEADINGS) as (keyof typeof READING_LEADINGS)[]).map((k) => ({
                  value: k,
                  label: t(`settings.leading.${k}`),
                }))}
              />
              <Segmented
                legend={t('settings.margins')}
                name={`${id}-margins`}
                value={settings.margins}
                onChange={(v) => void apply({ ...settings, margins: v })}
                options={(Object.keys(READING_MARGINS) as (keyof typeof READING_MARGINS)[]).map((k) => ({
                  value: k,
                  label: t(`settings.margin.${k}`),
                }))}
              />
              <Switch
                label={t('settings.justify')}
                checked={settings.justify}
                onChange={(v) => void apply({ ...settings, justify: v })}
              />
            </div>

            <p className={GROUP_LABEL}>{t('settings.listening')}</p>
            <div className={GROUP}>
              <Switch
                label={t('settings.highlightWord')}
                checked={settings.wordHighlight}
                onChange={(v) => void apply({ ...settings, wordHighlight: v })}
              />
            </div>

            {/* No keys on a touch screen, so nothing to list there. */}
            <p className={`${GROUP_LABEL} pointer-coarse:hidden`}>{t('settings.keyboard')}</p>
            <dl className={`${GROUP} pointer-coarse:hidden grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 px-3 py-3 font-text text-[13px]`}>
              {(pagesShowing ? PAGES_SHORTCUTS : SHORTCUTS).map(([keys, what]) => (
                <div key={what} className="contents">
                  <dt className="flex gap-1">
                    {keys.map((k) => (
                      <kbd
                        key={k}
                        className="inline-grid h-6 min-w-6 place-items-center rounded-control border border-rule-strong bg-ground px-1.5 font-text text-[11px] font-semibold text-ink shadow-[0_1px_0_var(--rule-strong)]"
                      >
                        {k}
                      </kbd>
                    ))}
                  </dt>
                  <dd className="text-ink-soft">{t(`settings.shortcut.${what}`)}</dd>
                </div>
              ))}
            </dl>

            <button
              type="button"
              onClick={() => void apply(DEFAULT_READING)}
              className="press mt-4 h-10 w-full rounded-control font-text text-[13px] font-semibold text-failed hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
            >
              {t('settings.reset')}
            </button>
          </>
        )}
        {error ? (
          <p role="status" className="mt-3 font-text text-xs leading-snug text-ink-soft">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}
