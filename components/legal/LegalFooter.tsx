import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FeedbackButton } from '@/components/feedback/FeedbackButton'
import { LanguageSwitcher } from '@/components/chrome/LanguageSwitcher'
import { AppIcon } from '@/components/binding/AppIcon'
import { BRAND } from '@/lib/brand'

/**
 * The legal links that have to exist on every page.
 *
 * In the root layout rather than per page: Google's OAuth policy requires
 * the privacy policy to be reachable from the home page without signing
 * in, and a page that can forget to carry them is a page that eventually
 * does. Quiet enough to ignore while reading, which is why it sits after
 * the reader's own bottom padding rather than fixed to the viewport. On a
 * page shorter than the screen the layout's column pushes it to the foot.
 */
export function LegalFooter({ signedIn = false }: { signedIn?: boolean }) {
  const t = useTranslations('legal')
  return (
    // The gutter sits INSIDE the max-width, as it does on every page's
    // main: outside it, the links started 32px left of the content above.
    <footer className="border-t border-rule py-6">
      <nav
        aria-label={t('footer.label')}
        className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-5 font-text text-xs text-ink-faint sm:px-8"
      >
        <Link href="/" aria-label={BRAND.name} className="inline-flex text-ink-soft transition-opacity hover:opacity-80">
          <AppIcon size={20} />
        </Link>
        <Link href="/terms" className="transition-colors duration-200 hover:text-ink">
          {t('footer.terms')}
        </Link>
        <Link href="/privacy" className="transition-colors duration-200 hover:text-ink">
          {t('footer.privacy')}
        </Link>
        <Link href="/refunds" className="transition-colors duration-200 hover:text-ink">
          {t('footer.refunds')}
        </Link>
        <Link href="/dmca" className="transition-colors duration-200 hover:text-ink">
          {t('footer.copyright')}
        </Link>
        {/* Signed in only: the form mails the operator, and the route
            refuses anyone without an account. */}
        {signedIn ? (
          <>
            <Link href="/support" className="transition-colors duration-200 hover:text-ink">
              {t('footer.support')}
            </Link>
            <FeedbackButton variant="footer" />
          </>
        ) : null}
        <LanguageSwitcher className="ml-auto" align="end" />
      </nav>
    </footer>
  )
}
