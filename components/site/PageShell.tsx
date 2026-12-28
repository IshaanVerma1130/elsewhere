import Link from 'next/link'
import { unstable_rethrow as rethrow } from 'next/navigation'
import type { ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { localizedPath } from '@/i18n/paths'
import { auth } from '@/lib/auth'
import { AppIcon } from '@/components/binding/AppIcon'
import { BRAND } from '@/lib/brand'
import { SiteThemeToggle } from './SiteThemeToggle'
import { MobileMenu, type MenuLink } from './MobileMenu'
import '@/components/landing/v5/landing.css'
import './pages.css'

/** The header's links, once: the row on a wide screen and the menu on a phone. A plain anchor for /pricing: it drops cross-origin isolation (see SiteFooter). */
const LINKS = [
  { href: '/try', id: 'try' },
  { href: '/read/epub-to-audiobook', id: 'formats' },
  { href: '/pricing', id: 'pricing', plain: true },
  { href: '/changelog', id: 'changelog' },
] as const

/**
 * The frame every public page outside the landing page wears: the
 * Elsewhere design system's tokens (.lp, from the landing page), its two
 * faces, and the boxy header. Pages put their own <main> inside.
 *
 * It reads the session only to swap "Sign in" for "Open your library". A
 * lookup that throws reads as signed out, so the privacy policy still opens
 * when the session store is down (see app/layout.tsx).
 */
export async function PageShell({ children, bar = true }: { children: ReactNode; bar?: boolean }) {
  let signedIn = false
  try {
    signedIn = Boolean((await auth())?.user)
  } catch (err) {
    rethrow(err)
  }
  const t = await getTranslations('site')
  const locale = await getLocale()
  const links: MenuLink[] = LINKS.map((l) => ({ href: localizedPath(l.href, locale), label: t(`shell.links.${l.id}`), plain: 'plain' in l }))

  return (
    <div className="lp pg">
      {bar && (
      <header className="pg-bar">
        <div className="pg-bar-fix">
          <div className="pg-bar-in">
            <Link href={localizedPath('/', locale)} className="lp-brand" aria-label={t('shell.home', { brand: BRAND.name })}>
              <AppIcon size={28} />
              {BRAND.name}
            </Link>
            <nav className="lp-links" aria-label={t('shell.site')}>
              {links.map((link) =>
                link.plain ? (
                  <a key={link.href} href={link.href}>
                    {link.label}
                  </a>
                ) : (
                  <Link key={link.href} href={link.href}>
                    {link.label}
                  </Link>
                ),
              )}
            </nav>
            <div className="lp-head-cta">
              {signedIn ? (
                <Link href="/library" className="lp-btn ink">{t('shell.library')}</Link>
              ) : (
                <>
                  <span className="mm-bar-only">
                    <SiteThemeToggle />
                  </span>
                  <Link href="/signin" className="lp-signin">{t('shell.signIn')}</Link>
                  <Link href="/signin" className="lp-btn ink">{t('shell.start')}</Link>
                </>
              )}
              <MobileMenu links={links} below={820}>
                {!signedIn && (
                  <>
                    <Link href="/signin" className="mm-link mm-extra">
                      {t('shell.signIn')}
                    </Link>
                    <div className="mm-link mm-extra mm-theme">
                      {t('shell.theme')}
                      <SiteThemeToggle />
                    </div>
                  </>
                )}
              </MobileMenu>
            </div>
          </div>
        </div>
      </header>
      )}
      {children}
    </div>
  )
}
