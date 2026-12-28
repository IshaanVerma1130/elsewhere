import type { CSSProperties, ReactNode } from 'react'
import type { Theme } from '@/lib/theme'

/**
 * Applies one of the app's themes to a single element rather than the page.
 * The token blocks in globals.css answer to `[data-theme-scope]` as well as
 * `:root[data-theme]`, so everything inside reads this theme's ground and
 * ink while `<html>` keeps whatever the site is wearing. It paints its own
 * ground and ink, because inherited colour would still be the site's.
 */
export function ThemeScope({
  theme,
  className,
  style,
  children,
}: {
  theme: Theme
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div data-theme-scope={theme} className={className ? `bg-ground text-ink ${className}` : 'bg-ground text-ink'} style={style}>
      {children}
    </div>
  )
}
