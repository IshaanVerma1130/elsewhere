import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { AppIcon } from '@/components/binding/AppIcon'
import { BRAND, PROFILES } from '@/lib/brand'
import { CURRENT_VERSION } from '@/lib/changelog/entries'
import { LEGAL } from '@/lib/legal'
import { LanguageSwitcher } from '@/components/chrome/LanguageSwitcher'
import { SITE_LINKS } from '@/lib/site/links'
import { localizedPath } from '@/i18n/paths'
import '@/components/landing/v5/landing.css'
import '@/components/site/pages.css'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

// `<` is escaped so no string in the data can close the script element early.
const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

/**
 * The footer a signed-out visitor sees: every public page, grouped, plus
 * the Organization and WebSite schema that tie the name, the logo and the
 * contact address to this site.
 *
 * Signed-out only. A crawler is always signed out, so it always gets the
 * full link graph; a signed-in reader is mid-book and keeps the quiet
 * LegalFooter. The links come from lib/site/links.ts, which /llms.txt reads
 * too, so the footer and what AI crawlers are told cannot drift.
 *
 * No layout shift: nothing here loads after first paint, and the wordmark's
 * box is sized in em of its own font size, so a font swap changes the
 * glyphs and never the height.
 */
export function SiteFooter() {
  const t = useTranslations('site')
  const tl = useTranslations('landing')
  const locale = useLocale()
  const org = `${BASE}/#organization`
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': org,
        name: BRAND.name,
        url: BASE,
        description: BRAND.tagline,
        logo: { '@type': 'ImageObject', url: new URL('/apple-icon.png', BASE).toString(), width: 180, height: 180 },
        email: LEGAL.email,
        contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: LEGAL.email, availableLanguage: ['en'] },
        knowsAbout: ['EPUB', 'Ebook readers', 'Audiobooks', 'Text-to-speech', 'Read-along narration'],
        ...(PROFILES.length > 0 ? { sameAs: PROFILES.map((p) => p.url) } : {}),
      },
      {
        '@type': 'WebSite',
        '@id': `${BASE}/#website`,
        url: BASE,
        name: BRAND.name,
        description: BRAND.tagline,
        inLanguage: 'en',
        publisher: { '@id': org },
      },
    ],
  }
  // Headings and labels are translated here; the table keeps them in English for /llms.txt.
  const groups = [
    ...SITE_LINKS.map((group) => ({
      key: group.heading,
      heading: t(`footer.groups.${group.id}`),
      links: group.links.map((link) => ({
        href: localizedPath(link.href, locale),
        label: link.format ? tl(`formatPages.${link.format}.title`) : link.plain ? link.label : t(`footer.links.${link.id}`),
      })),
    })),
    ...(PROFILES.length > 0
      ? [{ key: 'Follow', heading: t('footer.groups.follow'), links: PROFILES.map((p) => ({ href: p.url, label: p.label })) }]
      : []),
  ]

  return (
    <footer className="lp ft">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJson(schema) }} />
      <div className="lp-wrap">
        <div className="ft-top">
          <div className="ft-brand">
            <Link href={localizedPath('/', locale)} className="lp-brand">
              <AppIcon size={32} />
              {BRAND.name}
            </Link>
            <p className="ft-tag">{t('footer.tag')}</p>
            <p className="ft-sub">{BRAND.tagline}</p>
          </div>
          <nav aria-label={t('footer.site')} className="contents">
            {groups.map((group) => {
              const id = `footer-${group.key.toLowerCase().replace(/\s+/g, '-')}`
              return (
                <section key={group.key} aria-labelledby={id}>
                  <h2 id={id}>{group.heading}</h2>
                  <ul>
                    {group.links.map((link) => (
                      <li key={link.href}>
                        {link.href === '/pricing' ? (
                          // A plain anchor: /pricing drops cross-origin isolation so
                          // Paddle.js can load, and a soft navigation from an
                          // isolated page keeps that page's headers.
                          <a href={link.href}>{link.label}</a>
                        ) : link.href.startsWith('http') ? (
                          <a href={link.href} rel="me noopener">{link.label}</a>
                        ) : (
                          <Link href={link.href}>{link.label}</Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
          </nav>
        </div>
        <div className="ft-base">
          <p>
            © {new Date().getFullYear()} {BRAND.name}
          </p>
          <p>
            <Link href="/changelog">{t('footer.version', { version: CURRENT_VERSION })}</Link>
          </p>
          <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
          <LanguageSwitcher align="end" />
        </div>
      </div>
    </footer>
  )
}
