'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { LANGUAGE_COUNT, PRODUCTS, ROWS, SOURCES, VOICE_COUNT, type Claim, type Mark, type ProductId, type RowId } from './data'
import './compare.css'
import { BRAND } from '@/lib/brand'

const THEIRS = PRODUCTS.slice(1)

/**
 * "How it compares.": this product beside ElevenReader, Speechify, Kindle,
 * Apple Books and Readest, on ten rows, the last of which is where they do
 * better.
 *
 * One real table, server-rendered, for every visitor: a caption, column
 * headers, row headers, and the claim in words on every cell. Nothing is
 * pinned or held. On a wide screen the rows fade in as they scroll into
 * view, in CSS alone (`animation-timeline: view()`), and simply stand
 * where that is unsupported or motion is reduced. On a phone the row
 * headers and our column stay put while the five other columns snap past
 * one at a time, and the "1 of 5" under the table follows the scroll; that
 * counter is the only script here.
 *
 * The comparison closes on its date (note `compare`) and a disclosure
 * listing every source a claim was read from (data.ts). Note `compare`
 * links to that disclosure, so arriving at its hash opens it.
 */
export function Compare() {
  const t = useTranslations('landing')
  const scrollRef = useRef<HTMLDivElement>(null)
  const sourcesRef = useRef<HTMLDetailsElement>(null)
  const [shown, setShown] = useState(0)
  // Only a phone's table scrolls (compare.css), so only there is the
  // wrapper a focusable, "scrollable" region.
  const [phone, setPhone] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const sync = () => setPhone(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    const open = () => {
      if (window.location.hash === '#compare-sources' && sourcesRef.current) sourcesRef.current.open = true
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  // Which competitor column the phone's snap has settled on.
  const onScroll = () => {
    const el = scrollRef.current
    const col = el?.querySelector<HTMLElement>('thead th[data-theirs]')
    if (!el || !col || col.offsetWidth === 0) return
    const i = Math.round(el.scrollLeft / col.offsetWidth)
    setShown(Math.min(THEIRS.length - 1, Math.max(0, i)))
  }

  // The phone shows one competitor at a time; these step to the one before or
  // after, so the sideways scroll is never the only way to it.
  const goTo = (i: number) => {
    const el = scrollRef.current
    const col = el?.querySelector<HTMLElement>('thead th[data-theirs]')
    if (!el || !col) return
    const to = Math.min(THEIRS.length - 1, Math.max(0, i))
    el.scrollTo({ left: to * col.offsetWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <section id="compare" aria-labelledby="compare-title" className="cmp scroll-mt-14 py-10 sm:py-14">
      <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
        <h2
          id="compare-title"
          className="font-display text-[2.5rem] font-semibold leading-[1.05] tracking-[-0.025em] text-ink sm:text-[3.5rem]"
        >
          {t('compare.title')}
        </h2>
        <p className="mt-3 max-w-xl font-display text-lg leading-snug text-ink-soft sm:text-xl">
          {t('compare.lead')}
        </p>

        {/* Phone only (compare.css): which app is showing, and a way to the next. */}
        <div className="cmp-pager">
          <button type="button" onClick={() => goTo(shown - 1)} disabled={shown === 0} aria-label={t('compare.previous')}>
            <ChevronLeft aria-hidden />
          </button>
          <p aria-live="polite">
            <span className="text-ink">{THEIRS[shown].name}</span>
            <span className="text-ink-faint">{t('compare.pager', { n: shown + 1, total: THEIRS.length })}</span>
          </p>
          <button type="button" onClick={() => goTo(shown + 1)} disabled={shown === THEIRS.length - 1} aria-label={t('compare.next')}>
            <ChevronRight aria-hidden />
          </button>
        </div>

        <div className="cmp-frame" data-end={shown === THEIRS.length - 1 ? '' : undefined}>
        <div
          ref={scrollRef}
          onScroll={onScroll}
          role="region"
          aria-label={phone ? t('compare.tableScrollable') : t('compare.table')}
          tabIndex={phone ? 0 : undefined}
          className="cmp-wrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <table className="cmp-table">
            <caption className="sr-only">
              {t('compare.caption', {
                brand: BRAND.name,
                others: THEIRS.slice(0, -1).map((p) => p.name).join(', '),
                last: THEIRS[THEIRS.length - 1].name,
                date: t('compare.asOf'),
              })}
            </caption>
            <colgroup>
              <col className="cmp-col-head" />
              {PRODUCTS.map((p) => (
                <col key={p.id} className={p.id === 'audiobook' ? 'cmp-col-ours' : 'cmp-col-theirs'} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <td className="cmp-table__corner" />
                {PRODUCTS.map((p) => (
                  <th
                    key={p.id}
                    scope="col"
                    data-ours={p.id === 'audiobook' ? '' : undefined}
                    data-theirs={p.id === 'audiobook' ? undefined : ''}
                  >
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{t(`compare.rows.${row.id}.heading`)}</th>
                  {PRODUCTS.map((p) => (
                    <td key={p.id} data-ours={p.id === 'audiobook' ? '' : undefined}>
                      <Verdict claim={row.cells[p.id]} row={row.id} product={p.id} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>

        <p className="mt-8 text-sm text-ink-faint">
          {t('compare.asOfLine', { date: t('compare.asOf') })} —{' '}
          <a
            href="#compare-sources"
            className="underline underline-offset-2 hover:text-ink"
            onClick={() => {
              if (sourcesRef.current) sourcesRef.current.open = true
            }}
          >
            {t('compare.sourcesLink')}
          </a>
        </p>
        <details id="compare-sources" ref={sourcesRef} className="cmp-sources mt-3 scroll-mt-20 text-sm text-ink-soft">
          <summary className="cursor-pointer font-display font-semibold text-ink">{t('compare.sources.title')}</summary>
          <ul className="mt-3 space-y-2">
            {SOURCES.map((s) => (
              <li key={s.id}>
                <span className="text-ink">{t(`compare.sources.${s.id}`)}</span>
                <br />
                <a href={s.url} className="break-all underline underline-offset-2 hover:text-ink">
                  {s.url.replace(/^https:\/\//, '')}
                </a>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  )
}

function MarkIcon({ mark }: { mark: Mark }) {
  return (
    <svg className={`cmp-mark__icon cmp-mark__icon--${mark}`} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {mark === 'yes' ? <path d="M3.5 8.5l3 3 6-7" /> : null}
      {mark === 'partial' ? (
        <>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" className="cmp-mark__half" />
        </>
      ) : null}
      {mark === 'no' ? <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /> : null}
    </svg>
  )
}

/**
 * A cell: its mark in words with its icon, where the row asks yes or no,
 * then its line, and its footnote if it has one; "—" where nothing was
 * confirmed. A claim with a `brief` carries both lines and compare.css
 * shows one: the brief where the column is narrow, the note elsewhere.
 */
function Verdict({ claim, row, product }: { claim: Claim | null; row: RowId; product: ProductId }) {
  const t = useTranslations('landing')
  const words = { count: VOICE_COUNT, languages: LANGUAGE_COUNT }
  if (!claim) {
    return (
      <>
        <span aria-hidden="true" className="cmp-mark cmp-mark--unknown">
          —
        </span>
        <span className="sr-only">{t('compare.notConfirmed')}</span>
      </>
    )
  }
  return (
    <>
      {claim.mark ? (
        <span className={`cmp-mark cmp-mark--${claim.mark}`}>
          <MarkIcon mark={claim.mark} />
          {t(`compare.marks.${claim.mark}`)}
        </span>
      ) : null}
      <span className="cmp-note" data-has-brief={claim.brief ? '' : undefined}>
        {t(`compare.rows.${row}.cells.${product}.note`, words)}
      </span>
      {claim.brief ? (
        <span className="cmp-note cmp-note--brief">
          {t(`compare.rows.${row}.cells.${product}.brief`, words)}
          </span>
      ) : null}
    </>
  )
}
