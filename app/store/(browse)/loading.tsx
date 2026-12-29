import { useTranslations } from 'next-intl'
import { ShelfSkeleton } from '@/components/store/StoreShelf'

/**
 * The results column while it is fetched. Only the column: the band,
 * search and filters belong to the layout and stay put, so a filter
 * change does not flash the whole Store.
 */
export default function StoreLoading() {
  const t = useTranslations('store')
  return (
    <div aria-busy="true" className="min-h-[60vh] space-y-10">
      <p role="status" className="sr-only">
        {t('chrome.finding')}
      </p>
      <ShelfSkeleton />
      <ShelfSkeleton />
    </div>
  )
}
