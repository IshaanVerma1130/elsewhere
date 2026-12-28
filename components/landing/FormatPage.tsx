import Link from 'next/link'
import { Check, ChevronDown, Minus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { localizedPath } from '@/i18n/paths'
import { PageShell } from '@/components/site/PageShell'
import { FORMAT_PAGES, formatKeys, type FormatSlug } from '@/lib/landing/format-pages'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'

// `<` is escaped so no string in the data can close the script element early.
const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

/**
 * One /read/<slug> page: what this file type does here, said plainly, then
 * the way in. The page is server HTML with no script of its own, so it is
 * readable by a crawler and by a phone on a slow connection. The way in is
 * the sample first (/try, no account), because hearing the read-along is
 * the quickest honest explanation; the sign-in is the second button.
 *
 * Set in the Elsewhere design system through PageShell; every word comes
 * from messages/en/landing.json (`formatPages.<slug>`), and the FAQ
 * structured data stays in English.
 */
export function FormatPage({ slug }: { slug: FormatSlug }) {
  const t = useTranslations('landing')
  const locale = useLocale()
  const page = FORMAT_PAGES[slug]
  const keys = formatKeys(slug)
  const at = `formatPages.${slug}` as const
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: page.faq.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  }

  return (
    <PageShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJson(faqSchema) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toJson(breadcrumbSchema([{ name: page.title }])) }}
      />
      <main className="lp-wrap pg-bottom">
        <header className="pg-hero">
          <h1 className="pg-title">{t(`${at}.h1`)}</h1>
          <p className="pg-lead">{t(`${at}.lede`)}</p>
          <div className="pg-actions">
            <Link href={localizedPath('/try', locale)} className="lp-btn ink">{t('formatPage.sample')}</Link>
            <Link href="/signin" className="lp-btn quiet">{t('formatPage.own')}</Link>
          </div>
        </header>

        <section aria-labelledby="support-title" className="pg-sec">
          <h2 id="support-title" className="pg-eyebrow">{t('formatPage.support')}</h2>
          <ul className="pg-support" style={{ marginTop: 20 }}>
            {keys.support.map(({ id, status }) => (
              <li key={id}>
                <b>{t(`${at}.support.${id}`)}</b>
                <span>
                  {status === 'no' ? <Minus aria-hidden /> : <Check aria-hidden />}
                  {t(`formatPage.status.${status}`)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <div className="pg-sec pg-cols">
          {keys.sections.map(({ id, body }) => (
            <section key={id}>
              <h2>{t(`${at}.sections.${id}.heading`)}</h2>
              {body.map((p) => (
                <p key={p}>{t(`${at}.sections.${id}.body.${p}`)}</p>
              ))}
            </section>
          ))}
        </div>

        <section aria-labelledby="faq-title" className="pg-sec">
          <h2 id="faq-title" className="pg-h2">{t('formatPage.questions')}</h2>
          <div className="pg-faq">
            {keys.faq.map((id) => (
              <details key={id}>
                <summary>
                  {t(`${at}.faq.${id}.q`)}
                  <ChevronDown aria-hidden />
                </summary>
                <p>{t(`${at}.faq.${id}.a`)}</p>
              </details>
            ))}
          </div>
        </section>

        <nav aria-label={t('formatPage.related')} className="pg-sec">
          <h2 className="pg-eyebrow">{t('formatPage.also')}</h2>
          <ul className="pg-rel">
            {page.related.map((other) => (
              <li key={other}>
                <Link href={localizedPath(`/read/${other}`, locale)}>{t(`formatPages.${other}.title`)}</Link>
              </li>
            ))}
            <li>
              <Link href="/store">{t('formatPage.store')}</Link>
            </li>
          </ul>
        </nav>

        <section className="pg-sec" aria-labelledby="band-title">
          <div className="pg-band">
            <div>
              <h2 id="band-title">{t('formatPage.bandTitle')}</h2>
              <p>{t('formatPage.bandText')}</p>
            </div>
            <Link href="/signin" className="lp-btn ink">{t('formatPage.bandStart')}</Link>
          </div>
        </section>
      </main>
    </PageShell>
  )
}
