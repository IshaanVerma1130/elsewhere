import { GENRES } from '@/lib/gutenberg/genres'
import { GUTENBERG_LANGUAGES } from '@/lib/gutenberg/languages'
import { DEFAULT_QUERY, type StoreQuery } from '@/lib/gutenberg/store-query'
import type { Translator } from '@/i18n/types'

export const SORT_OPTIONS = ['popular', 'newest', 'oldest'] as const

export function yearLabel(y: number, t: Translator): string {
  return y < 0 ? t('filters.yearBc', { year: -y }) : String(y)
}

export function eraLabel(q: StoreQuery, t: Translator): string | null {
  if (q.from === null && q.to === null) return null
  if (q.from === null) return t('filters.authorsTo', { year: yearLabel(q.to!, t) })
  if (q.to === null) return t('filters.authorsFrom', { year: yearLabel(q.from, t) })
  return t('filters.authorsBetween', { from: yearLabel(q.from, t), to: yearLabel(q.to, t) })
}

export function languageLabel(langs: string[], t: Translator): string {
  if (langs.length === 0) return t('filters.anyLanguage')
  return langs.map((c) => (GUTENBERG_LANGUAGES.some((l) => l.code === c) ? t(`languages.${c}`) : c)).join(', ')
}

/** The filters that differ from the default, each with the query that drops it. */
export function activeFilters(q: StoreQuery, t: Translator): { label: string; search?: true; without: StoreQuery }[] {
  const out: { label: string; search?: true; without: StoreQuery }[] = []
  if (q.q) out.push({ label: t('filters.searchChip', { query: q.q }), search: true, without: { ...q, q: '' } })
  if (q.genre) {
    out.push({ label: GENRES.some((g) => g.slug === q.genre) ? t(`genres.${q.genre}`) : q.genre, without: { ...q, genre: null } })
  }
  if (q.subject) out.push({ label: t('filters.subject', { subject: q.subject }), without: { ...q, subject: null } })
  if (q.langs.join(',') !== DEFAULT_QUERY.langs.join(',')) {
    out.push({ label: languageLabel(q.langs, t), without: { ...q, langs: DEFAULT_QUERY.langs } })
  }
  const era = eraLabel(q, t)
  if (era) out.push({ label: era, without: { ...q, from: null, to: null } })
  if (q.sort !== 'popular') out.push({ label: t(`sorts.${q.sort}`), without: { ...q, sort: 'popular' } })
  return out
}
