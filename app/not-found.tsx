import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { Fallback, FALLBACK_PRIMARY } from '@/components/chrome/Fallback'

/**
 * Every book that is not yours answers 404 - on purpose, so a 403 never
 * confirms that someone else's book exists. That makes this a page real
 * readers see (a stale link, a deleted book), and it was Next's unstyled
 * default.
 */
export default async function NotFound() {
  const t = await getTranslations('metadata')
  return (
    <Fallback
      word="Not found"
      title={t('notFound.title')}
      actions={
        <Link href="/library" className={FALLBACK_PRIMARY}>
          {t('notFound.back')}
        </Link>
      }
    >
      <p>{t('notFound.body')}</p>
    </Fallback>
  )
}
