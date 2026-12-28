'use client'

import { Moon, Sun } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useTheme } from '@/components/chrome/ThemeToggle'
import type { Theme } from '@/lib/theme'
import './site-theme.css'

/** The grounds that read as Ink. Every other ground reads as Paper. */
const INK: Theme[] = ['dark', 'night', 'lamplight']

/**
 * The signed-out visitor's two themes: Paper and Ink.
 *
 * One button, because two grounds do not need a menu. It writes the same
 * `data-theme` and `localStorage.theme` the reader's picker does (useTheme),
 * so the choice follows a visitor into the app after they sign in, and the
 * inline script in app/layout.tsx applies it before first paint. A visitor
 * who had picked another reader ground sees it as the nearer of the two.
 * Until the theme is known (first render) it draws a same-size blank, so
 * nothing shifts.
 */
export function SiteThemeToggle({ className = '' }: { className?: string }) {
  const t = useTranslations('site')
  const [theme, choose] = useTheme()
  const ink = theme !== null && INK.includes(theme)
  const next = ink ? 'light' : 'dark'
  return (
    <button
      type="button"
      className={`lp-theme ${className}`}
      aria-label={ink ? t('theme.toPaper') : t('theme.toInk')}
      title={ink ? t('theme.paper') : t('theme.ink')}
      onClick={() => choose(next)}
      disabled={theme === null}
    >
      {theme === null ? null : ink ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </button>
  )
}
