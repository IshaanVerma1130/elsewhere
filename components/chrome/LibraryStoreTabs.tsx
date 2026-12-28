import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FeedbackButton } from '@/components/feedback/FeedbackButton'

/* Words, not buttons: the place you are in is underlined, the other is not. */
const TAB =
  'press inline-flex h-8 shrink-0 items-center px-2 font-text text-[0.9375rem] underline-offset-[6px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const IDLE = 'text-ink-soft hover:text-ink'
const ACTIVE = 'font-semibold text-ink underline decoration-2'

/** The two places books live: what you have, and where to find more. */
export function LibraryStoreTabs({ active }: { active: 'library' | 'store' }) {
  const t = useTranslations('chrome')
  return (
    <nav aria-label={t('libraryStoreTabs.label')} className="flex items-center gap-1.5">
      <Link href="/library" aria-current={active === 'library' ? 'page' : undefined} className={`${TAB} ${active === 'library' ? ACTIVE : IDLE}`}>
        {t('libraryStoreTabs.library')}
      </Link>
      <Link href="/store" data-tour="free-books" aria-current={active === 'store' ? 'page' : undefined} className={`${TAB} ${active === 'store' ? ACTIVE : IDLE}`}>
        {t('libraryStoreTabs.store')}
      </Link>
      <FeedbackButton variant="tab" />
    </nav>
  )
}
