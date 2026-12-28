'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Lamp, Moon, MoonStar, Newspaper, Sun, Sunset, type LucideIcon } from 'lucide-react'
import { usePresence } from '@/hooks/usePresence'
import { themeFromStorage, type Theme } from '@/lib/theme'

/**
 * Each ground painted in its own colours, not read from the tokens: the
 * tokens answer to whichever ground the page is on, and a swatch has to look
 * the same on all of them. The values are the ones in globals.css.
 */
export const CHOICES: { value: Theme; label: string; Icon: LucideIcon; ground: string; ink: string; edge: string }[] = [
  { value: 'light', label: 'Paper', Icon: Sun, ground: '#f4f1ea', ink: '#15130f', edge: '#b4ab99' },
  { value: 'newsprint', label: 'Newsprint', Icon: Newspaper, ground: '#e4e3df', ink: '#1b1b19', edge: '#a9a8a1' },
  { value: 'warm', label: 'Warm', Icon: Sunset, ground: '#f1e5cb', ink: '#1f1710', edge: '#b49f78' },
  { value: 'dark', label: 'Ink', Icon: Moon, ground: '#1c1c1e', ink: '#ececea', edge: '#4d4d50' },
  { value: 'night', label: 'Night', Icon: MoonStar, ground: '#000000', ink: '#d9d4ca', edge: '#3d3a33' },
  { value: 'lamplight', label: 'Lamplight', Icon: Lamp, ground: '#2a2118', ink: '#ecd3a6', edge: '#5c4b3a' },
]

/** The latest switch, so an earlier one finishing cannot clear a later one's flag. */
let switches = 0

/**
 * The reader's chosen ground, kept in step with the document.
 *
 * The page can hold several pickers at once - the band's, the phone menu's,
 * Settings' - and a choice made in one must show in the others, so the
 * source of truth is the data-theme attribute and every instance observes it.
 */
export function useTheme(): [Theme | null, (next: Theme) => void] {
  // Starts null so the first render matches the server, which cannot know the
  // reader's stored choice. The effect below fills it in on mount.
  const [theme, setTheme] = useState<Theme | null>(null)

  useEffect(() => {
    const read = () => {
      const attr = themeFromStorage(document.documentElement.dataset.theme ?? null)
      if (attr) {
        setTheme(attr)
        return
      }
      setTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  function choose(next: Theme) {
    const apply = () => {
      document.documentElement.dataset.theme = next
      setTheme(next)
    }
    // The new ground is laid over the old one as a sheet, top to bottom
    // (the wipe itself is in globals.css). A browser without view
    // transitions just changes ground, which is what it always did.
    const doc = document as Document & { startViewTransition?: (cb: () => void) => ViewTransition }
    // While the ground changes, no element runs its own colour transition:
    // hundreds would start at once and restyle the page every frame under
    // the wipe. Whatever happens to the transition, the flag must come off.
    const mine = ++switches
    const done = () => {
      if (mine === switches) document.documentElement.removeAttribute('data-theme-switching')
    }
    document.documentElement.setAttribute('data-theme-switching', '')
    try {
      if (doc.startViewTransition) {
        const transition = doc.startViewTransition(apply)
        transition.finished.then(done, done)
        transition.updateCallbackDone.catch(done)
      } else {
        apply()
        requestAnimationFrame(() => requestAnimationFrame(done))
      }
    } catch (error) {
      done()
      throw error
    }
    try {
      localStorage.setItem('theme', next)
    } catch {
      // Private window or blocked site data: the choice still applies to this
      // page, it simply will not outlive it. Not worth telling the reader.
    }
  }

  return [theme, choose]
}

/**
 * The grounds as swatches, one tap to choose. A radio group: one tab
 * stop, arrow keys move between grounds and choose as they go, as native
 * radios do.
 */
export function ThemeSwatches({
  label,
}: {
  label?: string
}) {
  const t = useTranslations('chrome')
  const [theme, choose] = useTheme()
  const group = useRef<HTMLDivElement>(null)

  function arrow(e: ReactKeyboardEvent<HTMLDivElement>) {
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    const at = CHOICES.findIndex((c) => c.value === theme)
    let to: number | undefined
    if (e.key in step) to = (Math.max(at, 0) + step[e.key] + CHOICES.length) % CHOICES.length
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = CHOICES.length - 1
    if (to === undefined) return
    e.preventDefault()
    choose(CHOICES[to].value)
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus()
  }

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label ?? t('theme.label')}
      onKeyDown={arrow}
      className="grid grid-cols-3 gap-1.5"
    >
      {CHOICES.map(({ value, ground, ink, edge }) => {
        const on = theme === value
        const name = t(`theme.grounds.${value}`)
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={name}
            // One tab stop for the group: the chosen ground, or the first
            // while the choice is still being read.
            tabIndex={on || (theme === null && value === CHOICES[0].value) ? 0 : -1}
            onClick={() => choose(value)}
            className="press group flex flex-col items-center gap-1.5 rounded-control px-1 py-1.5 font-text text-[0.75rem] text-ink-soft hover:text-ink aria-checked:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
          >
            <span
              aria-hidden
              style={{ background: ground, color: ink, borderColor: edge }}
              className={`relative grid h-10 w-10 place-items-center rounded-control border font-text text-[15px] font-semibold leading-none transition-shadow duration-200 ${
                on ? 'shadow-[0_0_0_2px_var(--ground),0_0_0_4px_var(--ink)]' : ''
              }`}
            >
              Aa
              {on ? (
                <span
                  style={{ background: ink, color: ground }}
                  className="m-fade absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full"
                >
                  <Check className="h-2.5 w-2.5" strokeWidth={3} />
                </span>
              ) : null}
            </span>
            {name}
          </button>
        )
      })}
    </div>
  )
}

/**
 * An hour of reading happens in more than one kind of room, so the ground is
 * the reader's call rather than the operating system's: paper, newsprint,
 * warm, ink, night or lamplight. The inline script in the root layout applies the stored choice
 * before first paint; this only ever changes it afterwards.
 *
 * From md up it is one icon that opens a small panel of swatches; in the
 * account menu (`labelled`) the swatches are laid in the panel
 * itself, since a popover inside a popover is a click for nothing.
 */
export function ThemeToggle({ labelled = false }: { labelled?: boolean }) {
  const t = useTranslations('chrome')
  const [theme] = useTheme()
  const [open, setOpen] = useState(false)
  const panel = usePresence<HTMLDivElement>(open)
  const id = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      // Focus goes back where it came from, or a keyboard user is left on
      // the document body at the top of the page.
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  // Focus starts on the chosen swatch, where a reader looking for "the other
  // one" expects to begin. Only on opening: a choice re-renders with a new
  // theme, and refocusing then would fight the arrow keys.
  useEffect(() => {
    if (!panel.mounted || !open) return
    panel.ref.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (labelled) {
    return (
      <div className="px-1.5 py-1">
        <ThemeSwatches />
      </div>
    )
  }

  const Current = CHOICES.find((c) => c.value === theme)?.Icon ?? Sun

  return (
    <div ref={wrap} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-label={t('theme.label')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        // The tip would sit on top of the panel it is describing.
        data-tip={open ? undefined : t('theme.label')}
        onClick={() => setOpen((o) => !o)}
        className="press grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink aria-expanded:bg-ground-sunk aria-expanded:text-ink"
      >
        {/* Shows the ground in use; the panel says what else there is. */}
        <Current key={theme ?? 'none'} aria-hidden className="m-fade h-4 w-4 [animation-duration:400ms]" />
      </button>
      {panel.mounted ? (
        <div
          ref={panel.ref}
          id={id}
          role="dialog"
          aria-label={t('theme.label')}
          className="m-pop absolute right-0 top-full z-40 mt-2 w-[19rem] rounded-float border border-rule bg-ground p-2.5 shadow-float"
        >
          <ThemeSwatches />
        </div>
      ) : null}
    </div>
  )
}
