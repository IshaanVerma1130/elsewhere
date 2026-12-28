import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { TopBand } from '@/components/chrome/TopBand'
import { WelcomeStatus } from '@/components/billing/WelcomeStatus'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  const t = await getTranslations('misc')
  return { title: t('welcome.meta.title') }
}

/**
 * Where Paddle's checkout sends a buyer after paying. Membership is granted
 * by Paddle's webhook, not by arriving here, so this page thanks them and
 * then waits for the server to say the plan has changed; it never claims it
 * on its own.
 */
export default async function WelcomePage() {
  await requireUserIdOrRedirect()
  const t = await getTranslations('misc')
  return (
    <>
      <TopBand title={t('welcome.title')} />
      <main className="mx-auto max-w-xl px-5 pb-24 pt-16 sm:px-8">
        <h1 className="font-display text-3xl font-semibold tracking-[-0.015em] text-ink">{t('welcome.thanks')}</h1>
        <WelcomeStatus />
        <Link
          href="/library"
          className="press mt-8 inline-flex h-11 items-center rounded-control bg-ink px-5 font-text text-base font-semibold text-ground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          {t('welcome.back')}
        </Link>
      </main>
    </>
  )
}
