import type { Metadata } from 'next'
import { getLocale, getTranslations } from 'next-intl/server'
import { PageShell } from '@/components/site/PageShell'
import { RELEASES, releaseId, type ChangeKind } from '@/lib/changelog/entries'
import { BRAND } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('misc')
  return {
    title: t('changelog.meta.title'),
    description: t('changelog.meta.description', { name: BRAND.name }),
    alternates: { canonical: '/changelog' },
  }
}

const KINDS: ChangeKind[] = ['new', 'fixed']

const formatDate = (iso: string, locale: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** `**bold**` in an entry becomes <strong>; nothing else is interpreted. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
        part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
      )}
    </>
  )
}

/**
 * Public, static copy from lib/changelog/entries.ts; no account data.
 *
 * The group's kind goes in `data-kind`, never a class: Tailwind's utilities
 * are global, and a class called `fixed` is `position: fixed`, which once
 * pulled every Fixed list out of the page.
 */
export default async function ChangelogPage() {
  const t = await getTranslations('misc')
  const locale = await getLocale()
  const latest = RELEASES[0]
  return (
    <PageShell>
      <main className="lp-wrap pg-bottom">
        <header className="cl-hero">
          <div>
            <h1 className="pg-title">{t('changelog.title')}</h1>
            <p className="pg-lead">{t('changelog.lead', { name: BRAND.name })}</p>
            {locale !== 'en' ? <p className="pg-lead">{t('changelog.english')}</p> : null}
            <p className="cl-now">
              <span className="cl-dot" aria-hidden />
              {t.rich('changelog.latestIs', { version: latest.version, b: (chunks) => <b>{chunks}</b> })}
              <time dateTime={latest.date}>{formatDate(latest.date, locale)}</time>
            </p>
            <nav className="cl-jump" aria-label={t('changelog.jump')}>
              {RELEASES.map((release) => (
                <a key={release.version} href={`#${releaseId(release.version)}`}>
                  v{release.version}
                </a>
              ))}
            </nav>
          </div>
          <div className="cl-plate" aria-hidden>
            <span>{t('changelog.release')}</span>
            <b>{latest.version.replace(/\.0$/, '')}</b>
          </div>
        </header>
        <div className="cl">
          {RELEASES.map((release, index) => {
            const id = releaseId(release.version)
            return (
              <article key={release.version} id={id} className="cl-rel" aria-labelledby={`${id}-title`}>
                <div className="cl-rail">
                  <a href={`#${id}`} className="cl-ver">
                    v{release.version}
                  </a>
                  <time dateTime={release.date}>{formatDate(release.date, locale)}</time>
                  {index === 0 && <span className="cl-latest">{t('changelog.latest')}</span>}
                </div>
                <div className="cl-body">
                  <h2 id={`${id}-title`}>{release.title}</h2>
                  <section className="cl-grp" data-kind="highlights">
                    <h3>{t('changelog.highlights')}</h3>
                    <p>
                      <Rich text={release.summary} />
                    </p>
                  </section>
                  {KINDS.map((kind) => {
                    const items = release.changes[kind]
                    if (!items?.length) return null
                    return (
                      <section key={kind} className="cl-grp" data-kind={kind}>
                        <h3>
                          {t(`changelog.kinds.${kind}`)} <span>{items.length}</span>
                        </h3>
                        <ul>
                          {items.map((item) => (
                            <li key={item}>
                              <Rich text={item} />
                            </li>
                          ))}
                        </ul>
                      </section>
                    )
                  })}
                </div>
              </article>
            )
          })}
        </div>
      </main>
    </PageShell>
  )
}
