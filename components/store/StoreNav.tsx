import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { LibraryStoreTabs } from '@/components/chrome/LibraryStoreTabs'
import { signInHref } from '@/lib/nav/sign-in'

/**
 * The Store's band controls. Signed out there is no Library to switch to,
 * so the tab would only bounce to sign-in; it says so instead.
 */
export function StoreNav({ signedIn, returnTo }: { signedIn: boolean; returnTo: string }) {
  const t = useTranslations('store')
  if (signedIn) return <LibraryStoreTabs active="store" />
  return (
    <Link
      href={signInHref(returnTo)}
      className="press inline-flex h-8 shrink-0 items-center px-2 font-text text-[0.9375rem] font-semibold text-ink underline decoration-rule-strong underline-offset-[6px] hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
    >
      {t('nav.signIn')}
    </Link>
  )
}
