'use client'

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { Theme } from '@/lib/theme'
import type { SampleBundle } from '@/lib/sample'
import { CHOICES } from '@/components/chrome/ThemeToggle'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import { SampleReader } from '@/components/sample/SampleReader'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderView } from '@/stores/readerViewStore'

/** The three grounds the stage offers, drawn exactly as the Aa panel draws them. */
const STAGE_THEMES: Theme[] = ['light', 'warm', 'dark']
const CHIPS = CHOICES.filter((c) => STAGE_THEMES.includes(c.value))

/**
 * How much of the stage must be on screen before it plays: 240px of it or
 * 30% of its height, whichever is less, so a tall stage that starts low on a
 * laptop still moves on the first screen.
 */
const IN_VIEW_PX = 240
const IN_VIEW_RATIO = 0.3

/**
 * The hero's reader: the sample book in the app's own reader and player,
 * reading itself aloud with the sound off until the visitor asks for it.
 *
 * The page's one live reader. The narration follow's spring and the
 * sentence lookup are module- and document-wide, so a second one anywhere
 * on the page would fight this one for them.
 *
 * While silent it plays whenever enough of it is on screen (IN_VIEW_*) and stops
 * when it leaves. Once the visitor has pressed Listen it is theirs: it plays
 * on while any of the stage is in sight, and stops once the stage has gone
 * entirely - its controls go with it, and nothing should keep talking where
 * it cannot be stopped - and it waits for Play when they come back. While
 * it plays silently, "Pause demo" beside the theme chips stops it (the
 * pill's own button is Listen then), and a reader who asked for less motion
 * is shown it standing still, with Play.
 *
 * Always in Scroll view, never Pages. Pages lays a spread out as a box
 * fixed to the window and turns off the document's scrolling while it is
 * up (globals.css, `html[data-reader-view="pages"]`), which would freeze
 * the landing page around the stage.
 */
export function HeroStage({ sample }: { sample: SampleBundle }) {
  const t = useTranslations('landing')
  const tChrome = useTranslations('chrome')
  const [theme, setTheme] = useState<Theme>('light')
  // Turned on the first time the stage is in view: the bar's muted start.
  const [armed, setArmed] = useState(false)
  // The visitor paused the silent demo; coming back into view must not undo it.
  const held = useRef(false)
  const box = useRef<HTMLDivElement | null>(null)
  const muted = usePlayerStore((s) => s.muted)
  const playing = usePlayerStore((s) => s.isPlaying)

  // Scroll view, whatever this browser chose for books before. A layout
  // effect, so it lands before the reader's own (passive) effect reads the
  // choice; the account default is the one setting that outranks the old
  // per-browser one. Put back on the way out, so /try opens as it always did.
  useLayoutEffect(() => {
    const { bookId, accountDefault } = useReaderView.getState()
    useReaderView.setState({ bookId: null, accountDefault: 'scroll', view: 'scroll' })
    return () => useReaderView.setState({ bookId, accountDefault })
  }, [])

  // The landing page and /try are the same book ('sample'), and a load of
  // the book already carried leaves the store alone, so a silence left here
  // would follow the visitor to /try. Stopped first, so nothing is heard in
  // the moment between unmuting and the player going.
  useEffect(
    () => () => {
      const s = usePlayerStore.getState()
      if (s.muted) s.pause()
      s.setMuted(false)
    },
    [],
  )

  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    // Less motion: never started for them, but still stopped off-screen if
    // they press Play themselves.
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    let seen = still
    const observer = new IntersectionObserver(
      ([entry]) => {
        const s = usePlayerStore.getState()
        const need = Math.min(IN_VIEW_PX, entry.boundingClientRect.height * IN_VIEW_RATIO)
        const inView = entry.isIntersecting && entry.intersectionRect.height >= need
        if (!seen) {
          // The first look: the bar's muted start (PlayerBar's autoplay).
          if (inView) {
            seen = true
            setArmed(true)
          }
          return
        }
        if (!s.muted) {
          // Heard aloud: stop once out of sight altogether, and never resume.
          if (!entry.isIntersecting && s.isPlaying) s.pause()
          return
        }
        if (inView) {
          if (!s.isPlaying && !held.current) void s.playMuted()
        } else {
          // On muted alone, not muted and playing: a start in flight has set
          // muted before isPlaying, and must not land off-screen.
          s.pause()
        }
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const toggleDemo = () => {
    const s = usePlayerStore.getState()
    if (s.isPlaying) {
      held.current = true
      s.pause()
    } else {
      held.current = false
      void s.playMuted()
    }
  }

  // Arrow keys move the choice, as in the Aa panel's picker.
  const onChipsKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    if (!(e.key in step)) return
    e.preventDefault()
    const at = CHIPS.findIndex((c) => c.value === theme)
    const next = CHIPS[(at + step[e.key] + CHIPS.length) % CHIPS.length]
    setTheme(next.value)
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)?.focus()
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label={t('heroStage.theme')} onKeyDown={onChipsKey} className="flex items-center gap-1.5">
          {CHIPS.map(({ value, ground, ink, edge }) => {
            const label = tChrome(`theme.grounds.${value}`)
            const on = theme === value
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={on}
                data-value={value}
                tabIndex={on ? 0 : -1}
                onClick={() => setTheme(value)}
                className="press flex h-10 items-center gap-2 rounded-control border border-transparent px-2 pr-3 font-text text-[13px] text-ink-soft hover:text-ink aria-checked:border-rule aria-checked:bg-ground-sunk aria-checked:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
              >
                <span
                  aria-hidden
                  style={{ background: ground, color: ink, borderColor: edge }}
                  className="grid h-7 w-7 place-items-center rounded-control border font-text text-[12px] font-semibold leading-none"
                >
                  Aa
                </span>
                {label}
              </button>
            )
          })}
        </div>
        {muted ? (
          <button
            type="button"
            aria-pressed={!playing}
            onClick={toggleDemo}
            className="press inline-flex h-10 items-center gap-1.5 rounded-control px-3 font-text text-[13px] text-ink-soft hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
          >
            {playing ? <Pause aria-hidden className="h-4 w-4" /> : <Play aria-hidden className="h-4 w-4" />}
            {t('heroStage.pause')}
          </button>
        ) : null}
      </div>
      <div ref={box} className="border border-rule">
        <ReaderStage theme={theme} height="clamp(22rem, 56svh, 34rem)" label={t('heroStage.stage')}>
          <div className="px-5 pt-8 sm:px-10 sm:pt-12">
            <SampleReader sample={sample} placement="inline" autoplay={armed ? 'muted' : false} />
          </div>
        </ReaderStage>
      </div>
    </div>
  )
}
