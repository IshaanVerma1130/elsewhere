'use client'

import { createContext, useContext, useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Sheet } from '@/components/chrome/Sheet'
import { GENRES } from '@/lib/gutenberg/genres'
import { GUTENBERG_LANGUAGES } from '@/lib/gutenberg/languages'
import {
  DEFAULT_QUERY,
  ERA_PICKS,
  isDefaultQuery,
  storeQueryString,
  type StoreQuery,
} from '@/lib/gutenberg/store-query'
import { activeFilters, SORT_OPTIONS } from './filter-chips'
import type { Translator } from '@/i18n/types'

const SEARCH_DEBOUNCE_MS = 400
const VISIBLE_GENRES = 8
const LANGUAGES = GUTENBERG_LANGUAGES.filter((l) => l.code !== '')

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const HEADING = 'mb-2 font-text text-[0.9375rem] font-semibold text-ink'
const CHOICE = 'flex min-h-8 cursor-pointer items-center gap-2.5 font-text text-[0.9375rem] text-ink-soft hover:text-ink has-[:checked]:text-ink has-[:checked]:font-semibold'
const INPUT = `h-9 min-w-0 rounded-control border border-field-edge bg-ground px-2.5 font-band text-base text-ink tnum placeholder:text-ink-faint hover:border-ink-faint sm:text-[0.875rem] ${focusRing}`

type StoreNav = { go: (next: StoreQuery) => void; pending: boolean }
const StoreNavContext = createContext<StoreNav | null>(null)

/**
 * Every Store change is a new URL, so Back, reload and a shared link all
 * land on it. One transition for the whole Store: the push keeps the old
 * results on screen until the new ones arrive (loading.tsx never shows),
 * so the results column needs the pending state to say it is working.
 */
export function StoreNavProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const go = (next: StoreQuery) => {
    const qs = storeQueryString(next)
    start(() => router.push(qs ? `/store?${qs}` : '/store', { scroll: false }))
  }
  return <StoreNavContext.Provider value={{ go, pending }}>{children}</StoreNavContext.Provider>
}

function useStoreNavigate(): StoreNav {
  const nav = useContext(StoreNavContext)
  if (!nav) throw new Error('useStoreNavigate outside StoreNavProvider')
  return nav
}

/** True while a Store navigation is in flight. */
export function useStorePending() {
  return useStoreNavigate().pending
}

/** Titles and authors, as the reader types; Enter searches at once. */
export function StoreSearch({ query }: { query: StoreQuery }) {
  const t = useTranslations('store')
  const { go } = useStoreNavigate()
  const [text, setText] = useState(query.q)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The latest query, for a debounced search that fires after a filter
  // changed: it must not push the filters it saw when the key was pressed.
  const latest = useRef(query)
  latest.current = query
  // What this box last searched for. A URL that arrives with that is our
  // own search landing, and the reader may have typed on since; anything
  // else is Back, a chip or Clear all, and the box follows it.
  const pushed = useRef(query.q)
  useEffect(() => {
    if (query.q !== pushed.current) {
      pushed.current = query.q
      setText(query.q)
    }
  }, [query.q])
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const submit = (value: string) => {
    if (timer.current) clearTimeout(timer.current)
    const q = value.replace(/\s+/g, ' ').trim()
    if (q === latest.current.q) return
    pushed.current = q
    go({ ...latest.current, q })
  }

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        submit(text)
      }}
      className="relative"
    >
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
      <input
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (timer.current) clearTimeout(timer.current)
          const value = e.target.value
          timer.current = setTimeout(() => submit(value), SEARCH_DEBOUNCE_MS)
        }}
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        autoComplete="off"
        spellCheck={false}
        maxLength={100}
        className={`h-11 w-full rounded-control border border-rule-strong bg-ground pl-9 pr-3 font-text text-base text-ink placeholder:text-ink-faint ${focusRing}`}
      />
    </form>
  )
}

/** How many filters differ from the default, the search aside: the phone's button says it. */
function filterCount(q: StoreQuery, t: Translator): number {
  return activeFilters(q, t).filter((f) => !f.search).length
}

/**
 * The filter column on wide screens; on a phone, a "Filters" button that
 * opens the same column as a sheet.
 */
export function StoreFilters({ query }: { query: StoreQuery }) {
  const t = useTranslations('store')
  const [open, setOpen] = useState(false)
  const n = filterCount(query, t)
  return (
    <>
      <div className="md:hidden">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={`press inline-flex h-10 items-center gap-2 rounded-control border border-rule-strong px-4 font-text text-[0.9375rem] text-ink hover:bg-ground-sunk ${focusRing}`}
        >
          <SlidersHorizontal aria-hidden className="h-4 w-4 text-ink-soft" />
          {n > 0 ? t('filters.titleWithCount', { count: n }) : t('filters.title')}
        </button>
        <Sheet open={open} onClose={() => setOpen(false)} title={t('filters.title')}>
          <FilterColumn query={query} />
        </Sheet>
      </div>
      <aside aria-label={t('filters.title')} className="hidden md:block">
        <FilterColumn query={query} />
      </aside>
    </>
  )
}

function FilterColumn({ query }: { query: StoreQuery }) {
  const t = useTranslations('store')
  const { go, pending } = useStoreNavigate()
  // The column renders twice (the phone's sheet and the wide aside), so
  // each copy's radio groups need names of their own.
  const uid = useId()
  const [allGenres, setAllGenres] = useState(() => {
    const i = GENRES.findIndex((g) => g.slug === query.genre)
    return i >= VISIBLE_GENRES
  })
  // Alphabetical by the label the reader sees, in their language. The short
  // list is still the biggest eight (GENRES is ordered by size), so folding
  // hides the small ones rather than whichever start with a late letter.
  const locale = useLocale()
  const biggest = new Set(GENRES.slice(0, VISIBLE_GENRES).map((g) => g.slug))
  // Every genre is always rendered, in one alphabetical order; the small
  // ones are folded shut rather than absent, so opening the list grows them
  // in where they belong instead of swapping the whole list.
  const genres = [...GENRES].sort((a, b) => t(`genres.${a.slug}`).localeCompare(t(`genres.${b.slug}`), locale))
  const folded = genres.filter((g) => !biggest.has(g.slug)).map((g) => g.slug)

  return (
    <div aria-busy={pending} className={`space-y-7 transition-opacity duration-200 ${pending ? 'opacity-60' : ''}`}>
      {!isDefaultQuery(query) ? (
        <button
          type="button"
          onClick={() => go(DEFAULT_QUERY)}
          className={`press font-text text-[0.9375rem] font-semibold text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${focusRing}`}
        >
          {t('filters.clearAll')}
        </button>
      ) : null}

      <fieldset>
        <legend className={HEADING}>{t('filters.genre')}</legend>
        <div className="space-y-0.5">
          {query.subject ? (
            <div className="flex items-start gap-2 pb-1 font-text text-[0.9375rem] font-semibold text-ink">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t('filters.subject', { subject: query.subject })}</span>
              <button
                type="button"
                aria-label={t('filters.clearSubject', { subject: query.subject })}
                onClick={() => go({ ...query, subject: null })}
                className={`press grid h-6 w-6 shrink-0 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink ${focusRing}`}
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
          <label className={CHOICE}>
            <input
              type="radio"
              name={`${uid}-genre`}
              checked={!query.genre && !query.subject}
              onChange={() => go({ ...query, genre: null, subject: null })}
              className="accent-[var(--ink)]"
            />
            {t('filters.allGenres')}
          </label>
          {genres.map((g) => {
            const shown = allGenres || biggest.has(g.slug)
            // Opening cascades: each folded row waits a beat longer than the
            // one above it, so the list falls open rather than appearing at
            // once. Closing has no delay, so it never lags behind the click.
            const delay = allGenres && !biggest.has(g.slug) ? Math.min(folded.indexOf(g.slug) * 6, 180) : 0
            return (
              // A 0fr row is the fold: height animates without measuring it.
              // The wrapper cancels the column's space-y (Tailwind 4 spaces with a bottom margin) (a folded row must
              // take no gap) and the row carries its own spacing. inert keeps
              // a folded radio out of the tab order and the accessibility tree.
              <div
                key={g.slug}
                inert={!shown}
                style={{ transitionDelay: `${delay}ms` }}
                className={`mb-0! grid transition-[grid-template-rows,opacity] duration-[var(--dur-state)] ease-[var(--ease-out)] ${
                  shown ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div
                  style={{ transitionDelay: `${delay}ms` }}
                  className={`min-h-0 overflow-hidden transition-transform duration-[var(--dur-state)] ease-[var(--ease-out)] ${
                    shown ? 'translate-y-0' : 'translate-y-[calc(var(--shift)*-0.75rem)]'
                  }`}
                >
                  <label className={`${CHOICE} mt-0.5`}>
                    <input
                      type="radio"
                      name={`${uid}-genre`}
                      checked={query.genre === g.slug}
                      // One topic between them: a genre replaces a subject.
                      onChange={() => go({ ...query, genre: g.slug, subject: null })}
                      className="accent-[var(--ink)]"
                    />
                    {t(`genres.${g.slug}`)}
                  </label>
                </div>
              </div>
            )
          })}
        </div>
        <button
          type="button"
          aria-expanded={allGenres}
          onClick={() => setAllGenres((v) => !v)}
          className={`press mt-1.5 font-text text-[0.9375rem] text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${focusRing}`}
        >
          {allGenres ? t('filters.fewerGenres') : t('filters.moreGenres')}
        </button>
      </fieldset>

      <fieldset>
        <legend className={HEADING}>{t('filters.language')}</legend>
        <div className="space-y-0.5">
          <label className={CHOICE}>
            <input
              type="checkbox"
              checked={query.langs.length === 0}
              onChange={() => go({ ...query, langs: query.langs.length === 0 ? DEFAULT_QUERY.langs : [] })}
              className="accent-[var(--ink)]"
            />
            {t('filters.anyLanguage')}
          </label>
          {LANGUAGES.map((l) => {
            const on = query.langs.includes(l.code)
            return (
              <label key={l.code} className={CHOICE}>
                <input
                  type="checkbox"
                  checked={on}
                  // Unchecking the last one leaves none: any language.
                  onChange={() =>
                    go({ ...query, langs: on ? query.langs.filter((c) => c !== l.code) : [...query.langs, l.code] })
                  }
                  className="accent-[var(--ink)]"
                />
                {t(`languages.${l.code}`)}
              </label>
            )
          })}
        </div>
      </fieldset>

      <EraFilter key={`${query.from}:${query.to}`} query={query} go={go} />

      <fieldset>
        <legend className={HEADING}>{t('filters.sort')}</legend>
        <div className="space-y-0.5">
          {SORT_OPTIONS.map((o) => (
            <label key={o} className={CHOICE}>
              <input
                type="radio"
                name={`${uid}-sort`}
                checked={query.sort === o}
                onChange={() => go({ ...query, sort: o })}
                className="accent-[var(--ink)]"
              />
              {t(`sorts.${o}`)}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}

type Era = 'AD' | 'BC'

/** ERA_PICKS labels are ids here; the words are in the catalog. */
const ERA_PICK_KEY: Record<string, string> = {
  Ancient: 'ancient',
  Medieval: 'medieval',
  '1500–1800': 'from1500',
  '1800s': 'from1800',
  '1900s': 'from1900',
}

function split(y: number | null): { year: string; era: Era } {
  if (y === null) return { year: '', era: 'AD' }
  return y < 0 ? { year: String(-y), era: 'BC' } : { year: String(y), era: 'AD' }
}

function EraFilter({ query, go }: { query: StoreQuery; go: (q: StoreQuery) => void }) {
  const t = useTranslations('store')
  const uid = useId()
  const [from, setFrom] = useState(() => split(query.from))
  const [to, setTo] = useState(() => split(query.to))
  const [error, setError] = useState<string | null>(null)

  const read = (v: { year: string; era: Era }): number | null | undefined => {
    if (v.year.trim() === '') return null
    const n = Number(v.year)
    if (!Number.isInteger(n) || n < 0) return undefined
    const y = v.era === 'BC' ? -n : n
    return y < -3000 || y > 2100 ? undefined : y
  }

  const apply = () => {
    const f = read(from)
    const upTo = read(to)
    if (f === undefined || upTo === undefined) return setError(t('filters.yearRange'))
    if (f !== null && upTo !== null && f > upTo) return setError(t('filters.fromAfterTo'))
    setError(null)
    go({ ...query, from: f, to: upTo })
  }

  const active = (p: (typeof ERA_PICKS)[number]) => p.from === query.from && p.to === query.to

  return (
    <fieldset>
      <legend className={HEADING}>{t('filters.era')}</legend>
      <div className="flex flex-wrap gap-1.5">
        {ERA_PICKS.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={active(p)}
            onClick={() => go(active(p) ? { ...query, from: null, to: null } : { ...query, from: p.from, to: p.to })}
            className={`press inline-flex h-8 items-center rounded-control border px-3 font-text text-[0.875rem] ${focusRing} ${
              active(p) ? 'border-ink bg-ink text-ground' : 'border-rule text-ink-soft hover:border-rule-strong hover:text-ink'
            }`}
          >
            {t(`filters.eraPicks.${ERA_PICK_KEY[p.label] ?? p.label}`)}
          </button>
        ))}
      </div>
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        {(
          [
            ['from', from, setFrom],
            ['to', to, setTo],
          ] as const
        ).map(([id, v, set]) => (
          <div key={id} className="flex items-center gap-2">
            <label className="w-10 shrink-0 font-text text-[0.875rem] text-ink-soft" htmlFor={`${uid}-${id}`}>
              {t(`filters.${id}`)}
            </label>
            <input
              id={`${uid}-${id}`}
              inputMode="numeric"
              pattern="[0-9]*"
              value={v.year}
              onChange={(e) => set({ ...v, year: e.target.value.replace(/[^0-9]/g, '') })}
              placeholder={t('filters.year')}
              className={`${INPUT} w-20`}
            />
            <select
              aria-label={t(`filters.${id}Era`)}
              value={v.era}
              onChange={(e) => set({ ...v, era: e.target.value as Era })}
              className={`${INPUT} w-[4.5rem]`}
            >
              <option value="AD">{t('filters.ad')}</option>
              <option value="BC">{t('filters.bc')}</option>
            </select>
          </div>
        ))}
        <button
          type="submit"
          className={`press inline-flex h-8 items-center rounded-control border border-rule-strong px-4 font-text text-[0.875rem] text-ink hover:bg-ground-sunk ${focusRing}`}
        >
          {t('filters.apply')}
        </button>
        {error ? (
          <p role="alert" className="font-text text-[0.8125rem] text-ink-soft">
            {error}
          </p>
        ) : null}
      </form>
    </fieldset>
  )
}

/** For the results' chips, which push the query without one filter. */
export function useStoreGo() {
  return useStoreNavigate().go
}

