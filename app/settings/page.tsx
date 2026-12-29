import { LanguageSwitcher } from '@/components/chrome/LanguageSwitcher'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { CloudStorageLink } from '@/components/settings/CloudStorageLink'
import { TopBand } from '@/components/chrome/TopBand'
import { ThemeSwatches } from '@/components/chrome/ThemeToggle'
import { InstallApp } from '@/components/install/InstallApp'
import { ReplayTour } from '@/components/tour/ReplayTour'
import { DefaultViewSetting } from '@/components/settings/DefaultView'
import { defaultViewFor } from '@/lib/reader-view-db'
import { BRAND } from '@/lib/brand'
import { DefaultVoice } from '@/components/settings/DefaultVoice'
import { defaultVoiceFor } from '@/lib/player/default-voice'
import { NEW_BOOK_PIPER_VOICE } from '@/lib/adapters/tts/piper-voices'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  // The guard, then everything the page shows in parallel: these used to
  // run one after another, and each is a round trip to the database.
  const userId = await requireUserIdOrRedirect()
  const t = await getTranslations('settings')
  const [voice, defaultView] = await Promise.all([
    defaultVoiceFor(userId),
    defaultViewFor(userId).catch(() => null),
  ])
  const defaultVoice = voice ?? NEW_BOOK_PIPER_VOICE

  return (
    <>
      <TopBand title={t('page.title')} wide />
      <CloudStorageLink />
      {/* On the same grid as the running head and every other page, with
          the measure held by the inner column - centred on its own, this
          page's left edge sat 175px in from the head's. */}
      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-10 sm:px-10">
        <div className="m-panel max-w-2xl">
          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.appearance.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.appearance.body')}
            </p>
            <div className="max-w-sm">
              <ThemeSwatches />
            </div>
          </section>

          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.language.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.language.body')}
            </p>
            <LanguageSwitcher side="down" />
          </section>

          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.defaultVoice.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.defaultVoice.body')}
            </p>
            <DefaultVoice initial={defaultVoice} />
          </section>

          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.readingView.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.readingView.body')}
            </p>
            <DefaultViewSetting initial={defaultView} />
          </section>

          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.install.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.install.body', { name: BRAND.name })}
            </p>
            <InstallApp variant="section" />
          </section>

          <section className="mb-10">
            <h2 className="mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {t('page.tour.title')}
            </h2>
            <p className="mb-4 max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
              {t('page.tour.body')}
            </p>
            <ReplayTour />
          </section>

          {/* Where the rest of the account went: it was ten sections long,
              and what is about the person (plan, data, cloud audio, sign
              out) is not a reading preference. */}
          <p className="max-w-[52ch] border-t border-rule pt-6 font-text text-[0.9375rem] leading-relaxed text-ink-soft">
            {t.rich('page.accountNote', {
              link: (c) => (
                <Link
                  href="/account"
                  className="text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                >
                  {c}
                </Link>
              ),
            })}
          </p>
        </div>
      </main>
    </>
  )
}
