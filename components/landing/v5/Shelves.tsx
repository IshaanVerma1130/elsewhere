import { useTranslations } from 'next-intl'
import { SHELF_COLLECTIONS } from '@/lib/store/shelves'

/**
 * Project Gutenberg's reading lists, as a way into the free Store for a
 * stranger. Plain anchors, like the header's Store link: this page drops
 * cross-origin isolation (next.config.ts), and a soft navigation would carry
 * that into the pages after it. The names are Gutenberg's and stay English.
 */
export function Shelves() {
  const t = useTranslations('landing')
  return (
    <section id="shelves" className="sec" aria-labelledby="shelves-h">
      <div className="wrap">
        <div className="sec-head" data-rise>
          <h2 id="shelves-h">{t('v5.shelves.title')}</h2>
          <p>{t('v5.shelves.lead')}</p>
        </div>
        <ul className="sh-chips" lang="en" data-rise>
          {SHELF_COLLECTIONS.map((c) => (
            <li key={c.slug}>
              <a href={`/store/shelves#${c.slug}`}>{c.title}</a>
            </li>
          ))}
        </ul>
        <p className="sh-more" data-rise>
          <a href="/store/shelves" className="sh-all">{t('v5.shelves.all')}</a>
        </p>
      </div>
    </section>
  )
}
