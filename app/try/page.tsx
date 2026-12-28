import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { loadSample } from '@/lib/sample'
import { PageShell } from '@/components/site/PageShell'
import { TryReader } from '@/components/site/TryReader'
import { EmbeddedSample } from '@/components/sample/EmbeddedSample'
import { auth } from '@/lib/auth'
import { parseTryEmbed } from '@/lib/try-embed'
import { localeAlternates } from '@/lib/site/alternates'

export const dynamic = 'force-dynamic'

// The canonical drops `?embed=1`, so the landing page's framed copy is not
// indexed as a second page.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('site')
  return {
    title: t('try.meta.title'),
    description: t('try.meta.description'),
    alternates: await localeAlternates('/try'),
  }
}

/**
 * The product, working, before anyone is asked for anything.
 *
 * No account, no upload, no 326MB download - the audio is already made.
 * Someone arriving from a link presses play and hears the read-along
 * within a second or two, which is the only honest way to explain what
 * this is.
 *
 * `?embed=1` draws only the reader and its player, for the landing page to
 * frame (see EmbeddedSample and lib/try-embed.ts). Without it the query is
 * ignored and the page is the one visitors share.
 */
export default async function TryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const embed = parseTryEmbed(await searchParams)
  const sample = await loadSample()
  if (embed.embed && sample) return <EmbeddedSample sample={sample} embed={embed} />
  // A visitor goes to sign in, not to /library and a redirect to it.
  const signedIn = Boolean((await auth())?.user)
  const t = await getTranslations('site')

  return (
    <PageShell>
      <main className="lp-wrap pg-bottom">
        <header className="pg-hero">
          <p className="pg-eyebrow">{sample ? `${sample.title}${sample.author ? ` · ${sample.author}` : ''}` : t('try.eyebrow')}</p>
          <h1 className="pg-title">{t('try.title')}</h1>
          <p className="pg-lead">
            {t('try.lead')}
          </p>
          <div className="pg-actions">
            <Link href={signedIn ? '/library' : '/signin'} className="lp-btn ink">
              {t('try.add')}
            </Link>
            <a href="/pricing" className="lp-btn quiet">{t('try.pricing')}</a>
          </div>
        </header>

        {sample ? (
          <>
            <div className="pg-reader">
              <TryReader sample={sample} />
            </div>
            <p className="pg-note">{sample.attribution}</p>
          </>
        ) : (
          <section className="pg-sec" aria-labelledby="no-sample">
            <h2 id="no-sample" className="pg-h2">{t('try.noSample.title')}</h2>
            <p className="pg-lead">
              {t.rich('try.noSample.text', {
                link: (c) => <Link href="/signin" style={{ textDecoration: 'underline' }}>{c}</Link>,
              })}
            </p>
          </section>
        )}
      </main>
    </PageShell>
  )
}
