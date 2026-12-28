import type { StoreQuery } from '@/lib/gutenberg/store-query'

/** Spec §4.2's shelves, in order. Each keeps the reader's languages. */
export function shelves(query: StoreQuery): { title: string; query: StoreQuery }[] {
  const genre = (title: string, slug: string) => ({ title, query: { ...query, genre: slug } })
  return [
    { title: 'Most read', query: { ...query, sort: 'popular' } },
    { title: 'Newly added to Project Gutenberg', query: { ...query, sort: 'newest' } },
    genre('Crime & mystery', 'crime-mystery'),
    genre('Science fiction & fantasy', 'sci-fi-fantasy'),
    genre('Adventure', 'adventure'),
    genre('Romance', 'romance'),
    genre('Philosophy & ethics', 'philosophy'),
    genre('Poetry', 'poetry'),
  ]
}
