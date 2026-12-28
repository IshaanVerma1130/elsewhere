'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ArrowLeft, House, LibraryBig } from 'lucide-react'
import { pageKey, previous } from '@/lib/nav/trail'

const CIRCLE =
  'press relative grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink sm:inline-flex sm:h-8 sm:w-auto sm:gap-1.5 sm:rounded-control sm:px-2.5 sm:-ml-2.5 sm:font-text sm:text-[0.875rem] sm:text-ink-soft sm:hover:text-ink sm:after:hidden'

/**
 * The running head's first control: the way back.
 *
 * There was none. From a book, Settings led to a page whose only exit was
 * "Library" - so getting back to the book meant the shelf and the book
 * again. Now it goes back to wherever this tab came from, and says where.
 *
 * On the shelf itself there is nowhere further back to go, so it is the
 * Library's own name there, and the arrow turns over into the shelf glyph.
 *
 * The book page is a third case: jumping to a chapter or chunk pushes
 * history entries (ChapterNav, the glide code), so the trail's Back would
 * step through reading positions instead of leaving the book - and there
 * was otherwise no way back to the shelf at all. `back="library"` skips
 * the trail and always leaves.
 */
export function HeadBack({
  signedIn,
  home = false,
  back,
}: {
  signedIn: boolean
  home?: boolean
  back?: 'library'
}) {
  const t = useTranslations('chrome')
  // Read after mount: the trail is per-tab sessionStorage, which the server
  // cannot see. Until then this is the plain link it degrades to.
  const [trailBack, setTrailBack] = useState<string | null>(null)
  useEffect(() => {
    if (!home && !back) setTrailBack(previous())
  }, [home, back])

  const fallback = signedIn ? '/library' : '/'
  const fallbackName = signedIn ? t('headBack.library') : t('headBack.home')

  if (home) {
    return (
      <Link href={fallback} aria-label={fallbackName} data-tip={fallbackName} data-tip-align="start" className={CIRCLE}>
        {signedIn ? (
          <LibraryBig aria-hidden className="m-turn h-4 w-4 sm:h-3.5 sm:w-3.5" />
        ) : (
          <House aria-hidden className="m-turn h-4 w-4 sm:h-3.5 sm:w-3.5" />
        )}
        <span className="hidden sm:inline">{fallbackName}</span>
      </Link>
    )
  }

  if (back === 'library') {
    const label = t('headBack.to.library')
    return (
      <Link
        href="/library"
        aria-label={label}
        data-tip={label}
        data-tip-align="start"
        className={`group/back ${CIRCLE}`}
      >
        <ArrowLeft
          aria-hidden
          className="m-turn h-4 w-4 transition-transform duration-300 ease-[var(--ease-out)] group-hover/back:-translate-x-0.5 sm:h-3.5 sm:w-3.5"
        />
        <span className="hidden sm:inline">{t('headBack.library')}</span>
      </Link>
    )
  }

  const label = trailBack ? t(`headBack.to.${pageKey(trailBack)}`) : signedIn ? t('headBack.to.library') : t('headBack.to.home')
  return (
    <Link
      href={trailBack ?? fallback}
      aria-label={label}
      data-tip={label}
      data-tip-align="start"
      onClick={(event) => {
        // The real history entry when there is one, so the page behind
        // comes back where the reader left it - scroll and all.
        if (!trailBack || event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        // The browser's own Back, which the app router follows.
        window.history.back()
      }}
      className={`group/back ${CIRCLE}`}
    >
      {/* Turns in from the shelf glyph's side as the page arrives, and
          leans back on hover to say which way it goes. */}
      <ArrowLeft
        aria-hidden
        className="m-turn h-4 w-4 transition-transform duration-300 ease-[var(--ease-out)] group-hover/back:-translate-x-0.5 sm:h-3.5 sm:w-3.5"
      />
      <span className="hidden sm:inline">{t('headBack.back')}</span>
    </Link>
  )
}
