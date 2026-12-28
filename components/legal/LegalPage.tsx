import Link from 'next/link'
import type { ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { PageShell } from '@/components/site/PageShell'

const POLICIES = [
  { href: '/terms', page: 'terms' },
  { href: '/privacy', page: 'privacy' },
  { href: '/refunds', page: 'refunds' },
  { href: '/dmca', page: 'dmca' },
] as const

/**
 * The shape every legal page takes.
 *
 * One measure, one date, no chrome of its own. These pages are read once,
 * under mild suspicion, by someone deciding whether to trust the service -
 * so they are set plainly, in the house type but with no motion and no
 * colour that is not doing a job, and they say when they last changed at
 * the top where that can be checked. The text itself is the page's own;
 * this only sets it.
 */
export function LegalPage({
  page,
  updated,
  children,
}: {
  page: (typeof POLICIES)[number]['page']
  /** ISO date. Printed, and the thing a reader checks first. */
  updated: string
  children: ReactNode
}) {
  const t = useTranslations('legal')
  const translated = useLocale() !== 'en'
  return (
    <PageShell>
      <main className="lp-wrap pg-bottom">
        <header className="pg-hero">
          <p className="pg-eyebrow">{t('page.eyebrow')}</p>
          <h1 className="pg-title">{t(`${page}.title`)}</h1>
          <p className="pg-updated">{t('page.updated', { date: updated })}</p>
          {translated ? <p className="pg-updated">{t('page.binding')}</p> : null}
        </header>
        <div className="pg-legal">
          <nav className="pg-side" aria-label={t('page.navLabel')}>
            <p>{t('page.eyebrow')}</p>
            {POLICIES.map((policy) => (
              <Link key={policy.href} href={policy.href} aria-current={policy.page === page ? 'page' : undefined}>
                {t(`${policy.page}.navLabel`)}
              </Link>
            ))}
          </nav>
          <article className="pg-prose">{children}</article>
        </div>
      </main>
    </PageShell>
  )
}
