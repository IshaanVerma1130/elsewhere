import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { auth, requireUserIdOrRedirect } from '@/lib/auth'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'
import { TopBand } from '@/components/chrome/TopBand'
import { SignOutButton } from '@/components/chrome/SignOutButton'
import { AccountData } from '@/components/settings/AccountData'
import { CloudStorage } from '@/components/settings/CloudStorage'
import { Bookplate } from '@/components/account/Bookplate'
import { ChangePassword } from '@/components/account/ChangePassword'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account')
  return { title: t('page.title') }
}

const HEADING = 'mb-1.5 font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink'
const BODY = 'max-w-[52ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft'

export default async function AccountPage() {
  const userId = await requireUserIdOrRedirect()
  const t = await getTranslations('account')
  const user = (await auth())?.user
  const email = user?.email ?? ''

  return (
    <>
      <TopBand title={t('page.title')} wide />
      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-10 sm:px-10">
        <div className="m-panel max-w-2xl">
          {/* Whose account this is, as the menu's header says it. */}
          <div className="mb-10 flex items-center gap-3">
            <Bookplate userId={userId} name={user?.name ?? null} email={email} size={44} />
            <p className="min-w-0 truncate font-text text-[0.9375rem] font-semibold leading-tight text-ink">{email}</p>
          </div>

          <section>
            <h2 className={HEADING}>{t('password.title')}</h2>
            <p className={`${BODY} mb-4`}>{t('password.body')}</p>
            <ChangePassword min={PASSWORD_MIN} max={PASSWORD_MAX} />
          </section>

          <CloudStorage />

          <div className="mt-10 border-t border-rule pt-6">
            <AccountData email={email || null} />
          </div>

          <section className="mt-10 border-t border-rule pt-6">
            <h2 className={HEADING}>{t('session.title')}</h2>
            <p className={`${BODY} mb-4`}>{t('session.body')}</p>
            <SignOutButton labelled />
          </section>
        </div>
      </main>
    </>
  )
}
