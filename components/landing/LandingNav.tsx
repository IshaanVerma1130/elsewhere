import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { SiteThemeToggle } from '@/components/site/SiteThemeToggle'
import { AppIcon } from '@/components/binding/AppIcon'
import { InstallApp } from '@/components/install/InstallApp'
import { BRAND } from '@/lib/brand'

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Not TopBand. That component hard-codes a "Library" link as its first
 * element, which for a signed-out stranger is a link to the sign-in wall
 * this page exists to replace - and it renders a settings link and a sign
 * out control from the session, neither of which belongs here.
 *
 * The theme toggle does belong: both reading grounds are designed rather
 * than inverted, and someone deciding whether this is a place they want to
 * read for hours should be able to see the one they read in.
 *
 * The header is sticky, so every anchored section carries a scroll margin
 * at least the bar's ~3.5rem (scroll-mt-14, or more); change the bar's height and those move with
 * it. The centre links are four anchors, in the order the page runs:
 * Features lands on the first of the seven sections, Store on the free
 * Store. All four always render, so none can link to nothing. They hide on
 * phones (the page is one scroll, and the primary action stays in the
 * bar), and "Compare" waits for md, where the bar has room for a fourth.
 */
export function LandingNav({ base = '' }: { base?: string } = {}) {
  const t = useTranslations('landing')
  const anchor = `transition-colors hover:text-ink ${FOCUS}`
  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-ground/80 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-3 sm:px-8">
        <Link href="/" className={`inline-flex items-center gap-2 font-band text-sm font-semibold tracking-[-0.01em] text-ink ${FOCUS}`}>
          <AppIcon size={24} />
          {BRAND.name}
        </Link>
        <nav
          aria-label={t('v5.header.nav')}
          className="hidden flex-1 items-center justify-center gap-6 font-band text-sm text-ink-soft sm:flex"
        >
          <a href={`${base}#read-along`} className={anchor}>{t('nav.features')}</a>
          <a href={`${base}#free-store`} className={anchor}>{t('nav.store')}</a>
          <a href={`${base}#compare`} className={`hidden md:inline ${anchor}`}>{t('nav.compare')}</a>
          <a href={`${base}#faq`} className={anchor}>{t('v5.header.links.faq')}</a>
        </nav>
        <div className="flex-1 sm:hidden" />
        <Link href="/signin" className={`font-band text-sm text-ink-soft transition-colors hover:text-ink ${FOCUS}`}>
          {t('v5.header.signIn')}
        </Link>
        <InstallApp variant="link" />
        <SiteThemeToggle />
        <Link
          href="/signin"
          className={`rounded-sm bg-ink px-3.5 py-1.5 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90 ${FOCUS}`}
        >
          {t('hero.start')}
        </Link>
      </div>
    </header>
  )
}
