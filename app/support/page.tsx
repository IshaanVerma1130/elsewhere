import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { TopBand } from '@/components/chrome/TopBand'
import { FeedbackButton } from '@/components/feedback/FeedbackButton'
import { LINK } from '@/components/account/buttons'
import { LEGAL } from '@/lib/legal'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  const t = await getTranslations('misc')
  return { title: t('support.meta.title') }
}

const HEADING = 'mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink'
const BODY = 'max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft'

/**
 * Where a signed-in reader goes when something is wrong. It points at the
 * places that already do each job (the account page for billing, the
 * policies for what is promised) and ends with the one thing only a person
 * can answer: a message. Signed-in only, like the feedback form it carries:
 * the message arrives from a known account the operator can answer, and the
 * page lists nothing a stranger would need.
 */
export default async function SupportPage() {
  await requireUserIdOrRedirect()
  const t = await getTranslations('misc')
  const account = (chunks: React.ReactNode) => (
    <a href="/account" className={LINK}>
      {chunks}
    </a>
  )
  return (
    <>
      <TopBand title={t('support.title')} wide />
      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-10 sm:px-10">
        <div className="m-panel max-w-2xl">
          <section className="mb-10">
            <h2 className={HEADING}>{t('support.billing.heading')}</h2>
            <p className={BODY}>
              {t.rich('support.billing.body', { account })}
            </p>
          </section>

          <section className="mb-10">
            <h2 className={HEADING}>{t('support.refunds.heading')}</h2>
            <p className={BODY}>
              {t.rich('support.refunds.body', {
                account,
                policy: (chunks) => (
                  <a href="/refunds" className={LINK}>
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </section>

          <section className="mb-10">
            <h2 className={HEADING}>{t('support.data.heading')}</h2>
            <p className={BODY}>
              {t.rich('support.data.body', { account })}
            </p>
          </section>

          <section className="border-t border-rule pt-6">
            <h2 className={HEADING}>{t('support.write.heading')}</h2>
            <p className={`${BODY} mb-4`}>
              {t.rich('support.write.body', {
                mail: () => (
                  <a href={`mailto:${LEGAL.email}`} className={LINK}>
                    {LEGAL.email}
                  </a>
                ),
              })}
            </p>
            <FeedbackButton variant="labelled" label={t('support.write.send')} />
          </section>
        </div>
      </main>
    </>
  )
}
