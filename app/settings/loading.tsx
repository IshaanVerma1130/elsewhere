import { SkeletonHead } from '@/components/chrome/Skeleton'

/** The page's shape while it is fetched, so opening Settings answers at once - see Skeleton. */
export default function SettingsLoading() {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        Opening settings…
      </p>
      <SkeletonHead />
      <main className="mx-auto max-w-[96rem] px-5 pb-24 pt-10 sm:px-10">
        <div className="max-w-2xl space-y-10">
          {Array.from({ length: 4 }, (_, i) => (
            <span
              key={i}
              className="block h-24 rounded-control bg-ground-sunk skeleton"
              style={{ animationDelay: `${i * 90}ms` }}
            />
          ))}
        </div>
      </main>
    </div>
  )
}
