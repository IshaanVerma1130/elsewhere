import { useTranslations } from 'next-intl'
import { SkeletonHead, SkeletonLines } from '@/components/chrome/Skeleton'
import { BookFrame } from '@/components/library/OpenBook'

/** The book page's shape while it is fetched - see Skeleton. */
export default function BookLoading() {
  const t = useTranslations('book')
  return (
    <div aria-busy="true">
      {/* The opening cover lands here, so the flight starts on the tap
          rather than after the whole book has come from the server. */}
      <BookFrame />
      <p role="status" className="sr-only">
        {t('page.opening')}
      </p>
      <SkeletonHead band />
      <main className="mx-auto max-w-5xl px-5 pb-64 pt-3 sm:px-8">
        <div className="border-b border-rule py-3">
          <span className="block h-3.5 w-56 rounded-cover bg-ground-sunk skeleton" />
        </div>
        <div className="mt-8 grid gap-10 md:grid-cols-[180px_minmax(0,1fr)] lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-14">
          <div className="hidden md:block">
            <SkeletonLines count={10} widths={['80%', '65%', '90%', '55%', '75%']} />
          </div>
          <div className="max-w-[68ch]">
            <span className="mb-8 block h-7 w-2/3 rounded-cover bg-ground-sunk skeleton" />
            <SkeletonLines count={14} widths={['100%', '96%', '98%', '92%', '99%', '64%']} />
          </div>
        </div>
      </main>
    </div>
  )
}
