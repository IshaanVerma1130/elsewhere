import Link from 'next/link'
import { Check, Play } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { localizedPath } from '@/i18n/paths'
import { AppIcon } from '@/components/binding/AppIcon'

// Real Project Gutenberg covers, the same ones the app's library shelf shows.
const COVERS = ['1342', '215', '2591', '103', '1727', '3011', '831', '1514', '67979']
const BARS = 72

/** The bars swell toward the middle and die away at both ends, so the wall of sound does not just stop at the edges. */
const envelope = (i: number) => 0.15 + 0.85 * Math.sin((Math.PI * (i + 0.5)) / BARS) ** 0.8

/**
 * The last scene: a shelf of real books drifting past under a warm lamp, a
 * wall of sound rising off it, and one large play button. The sentence above
 * it is read word by word by the same underline the book uses, so the page
 * ends the way the product starts.
 */
export function Closing() {
  const locale = useLocale()
  const t = useTranslations('landing')
  const LINE = t('v5.closing.line')
  const CHIPS = [t('v5.closing.chips.free'), t('v5.closing.chips.noCard'), t('v5.closing.chips.onDevice')]
  const shelf = [...COVERS, ...COVERS]
  return (
    <section className="fin" aria-labelledby="end-title">
      <div className="wrap">
        <div className="end-in" data-rise>
          <AppIcon size={128} className="end-icon" />
          <h2 id="end-title">{t('v5.closing.title')}</h2>
          <p className="end-line" data-playing="true">
            {LINE.split(' ').map((w, i) => (
              <span key={i} className="bk-w" style={{ '--i': i } as CSSProperties}>{w} </span>
            ))}
          </p>
          <Link href="/signin" className="end-play press">
            <span className="end-disc"><Play aria-hidden /></span>
            {t('v5.closing.start')}
          </Link>
          <ul className="fin-chips">
            {CHIPS.map((c) => <li key={c}><Check aria-hidden />{c}</li>)}
          </ul>
          <p className="end-meta"><Link href={localizedPath('/try', locale)}>{t('v5.closing.sample')}</Link></p>
        </div>
      </div>

      <div className="fin-bars" aria-hidden="true">
        {Array.from({ length: BARS }, (_, i) => (
          <i key={i} style={{ '--h': Math.round((24 + ((i * 37) % 62)) * envelope(i)), '--d': `${((i * 13) % 17) / 10}s` } as CSSProperties} />
        ))}
      </div>
      <div className="fin-shelf" aria-hidden="true">
        <ul className="fin-track">
          {shelf.map((id, i) => (
            <li key={i} className="fin-book">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/shelf/${id}.jpg`} alt="" width={200} height={300} loading="lazy" />
            </li>
          ))}
        </ul>
        <div className="fin-board" />
      </div>
    </section>
  )
}
