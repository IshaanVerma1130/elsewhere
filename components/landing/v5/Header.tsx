'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { localizedPath } from '@/i18n/paths'
import { AppIcon } from '@/components/binding/AppIcon'
import { Wordmark } from '@/components/binding/Wordmark'
import { BRAND } from '@/lib/brand'
import { useTheme } from '@/components/chrome/ThemeToggle'
import type { Theme } from '@/lib/theme'
import { MobileMenu, type MenuLink } from '@/components/site/MobileMenu'

const INK: Theme[] = ['dark', 'night', 'lamplight']

/** The header's links, once: the row on a wide screen and the menu on a phone. */
const LINKS = [
  { href: '#why', id: 'why' },
  { href: '#features', id: 'features' },
  { href: '#how', id: 'how' },
  // Public and signed out: the free-books Store is a page, so a plain anchor like the changelog.
  { href: '/store', id: 'store' },
  { href: '#pricing', id: 'pricing' },
  { href: '#faq', id: 'faq' },
  // A page, not a section, and a plain anchor: this page drops cross-origin isolation (next.config.ts), and a soft navigation would carry that into the pages after it.
  { href: '/changelog', id: 'changelog' },
] as const

/**
 * The ground switch. The page opens on Ink for anyone who has not chosen
 * here (see the script in LandingV5); a click is a real choice, stored like
 * the reader's own, and from then on the page follows it.
 */
function GroundToggle() {
  const t = useTranslations('landing')
  const [theme, choose] = useTheme()
  const ink = theme !== null && INK.includes(theme)
  return (
    <button
      type="button"
      className="ground-toggle press"
      aria-label={ink ? t('v5.header.toPaper') : t('v5.header.toInk')}
      title={ink ? t('v5.header.paper') : t('v5.header.ink')}
      disabled={theme === null}
      onClick={() => {
        try {
          localStorage.setItem('lp-toggled', '1')
        } catch {
          // Blocked storage: the choice still applies to this visit.
        }
        choose(ink ? 'light' : 'dark')
      }}
    >
      {theme === null ? null : ink ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </button>
  )
}

/*
 * A plain bar at the top of the page; past 40px of scroll it becomes a
 * floating glass pill, and stays one until the page is back at the very top.
 * The two thresholds differ so it cannot flicker at the boundary.
 */
export function Header() {
  const t = useTranslations('landing')
  const locale = useLocale()
  const [pill, setPill] = useState(false)
  const links: MenuLink[] = LINKS.map(({ href, id }) => ({ href, label: t(`v5.header.links.${id}`), plain: true }))

  useEffect(() => {
    let raf = 0
    const read = () => {
      raf = 0
      const y = window.scrollY
      setPill((was) => (was ? y > 4 : y > 40))
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read)
    }
    read()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <header className={`hd${pill ? ' is-pill' : ''}`}>
      <div className="hd-in">
        <Link href={localizedPath('/', locale)} className="hd-brand" aria-label={BRAND.name}>
          <AppIcon size={28} className="h-7 w-7" />
          <Wordmark className="text-[1.375rem] leading-none" />
        </Link>
        <nav className="hd-links" aria-label={t('v5.header.nav')}>
          {links.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <div className="hd-cta">
          <span className="mm-bar-only">
            <GroundToggle />
          </span>
          <Link href="/signin" className="hd-signin">{t('v5.header.signIn')}</Link>
          <Link href="/signin" className="glass press hd-start">{t('v5.header.start')}</Link>
          <MobileMenu links={links} below={1180}>
            <Link href="/signin" className="mm-link mm-extra">{t('v5.header.signIn')}</Link>
            <div className="mm-link mm-extra mm-theme">
              {t('v5.header.theme')}
              <GroundToggle />
            </div>
          </MobileMenu>
        </div>
      </div>
    </header>
  )
}
