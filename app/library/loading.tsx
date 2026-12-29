import { useTranslations } from 'next-intl'
import { SkeletonHead } from '@/components/chrome/Skeleton'

/** The shelf's shape while it is fetched - see Skeleton. */
export default function LibraryLoading() {
  const t = useTranslations('library')
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        {t('page.opening')}
      </p>
      <SkeletonHead />
      <main className="mx-auto max-w-5xl px-5 pb-24 pt-10 sm:px-8">
        <span className="block h-14 rounded-control border border-dashed border-rule" />
        <div className="mt-10 grid grid-cols-2 gap-x-5 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <span
              key={i}
              className="block aspect-[2/3] rounded-cover bg-ground-sunk skeleton"
              style={{ animationDelay: `${i * 90}ms` }}
            />
          ))}
        </div>
      </main>
    </div>
  )
}
