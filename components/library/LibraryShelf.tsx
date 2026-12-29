'use client'

import { useMemo, useState } from 'react'
import { CheckSquare, Search } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { BookCard, type BookCardData } from './BookCard'
import { AddEpubButton } from './AddEpubButton'
import { WantToReadGrid, type WantBook } from './WantToReadGrid'
import { SelectBar } from './SelectBar'
import { shelfView, tabOf, type LibrarySort, type LibraryTab, type ShelfBook } from '@/lib/library/shelf'

export type BookCardProps = BookCardData

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
const CONTROL = `h-9 rounded-control border border-field-edge bg-ground font-text text-base text-ink hover:border-ink-faint sm:text-[0.875rem] ${focusRing}`
const BUTTON = `press inline-flex h-9 items-center gap-2 rounded-control px-3 font-text text-[0.875rem] disabled:opacity-50 ${focusRing}`

const TABS: LibraryTab[] = ['all', 'want', 'finished']

const SORTS: LibrarySort[] = ['recent', 'added', 'title', 'author']

/**
 * The shelf, organised: tabs, a search and a sort over the books already
 * on the page. The tab and sort are kept in the URL (replaced, not pushed,
 * so Back leaves the Library rather than stepping through tabs); the
 * search is not, being something typed for the moment.
 */
export function LibraryShelf({
  books: given,
  want,
  initialTab,
  initialSort,
}: {
  books: (ShelfBook & { card: BookCardProps })[]
  want: WantBook[]
  initialTab: LibraryTab
  initialSort: LibrarySort
}) {
  const t = useTranslations('library')
  const [tab, setTab] = useState(initialTab)
  const [sort, setSort] = useState(initialSort)
  const [search, setSearch] = useState('')
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /*
   * Deleted by Select, and hidden until the refreshed shelf arrives: in
   * between, the old props still list them, as links to pages that 404.
   */
  const [deleted, setDeleted] = useState<Set<string>>(new Set())
  const books = useMemo(() => given.filter((b) => !deleted.has(b.id)), [given, deleted])
  /** A multi-delete is running: nothing may unmount the bar reporting it. */
  const [deleting, setDeleting] = useState(false)

  const counts = useMemo(() => {
    const finished = books.filter((b) => tabOf(b) === 'finished').length
    return { all: books.length, want: want.length, finished } satisfies Record<LibraryTab, number>
  }, [books, want.length])

  const view = useMemo(
    () => (tab === 'want' ? [] : (shelfView(books, tab, sort, search) as typeof books)),
    [books, tab, sort, search],
  )

  // Only what is on screen counts as selected: changing tab or search
  // keeps the choices still visible, and Select all means this view.
  const chosen = useMemo(() => view.filter((b) => selected.has(b.id)).map((b) => b.id), [view, selected])
  const titles = useMemo(() => new Map(books.map((b) => [b.id, b.title])), [books])

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  const remember = (next: { tab?: LibraryTab; sort?: LibrarySort }) => {
    const url = new URL(window.location.href)
    if (next.tab) url.searchParams.set('tab', next.tab)
    if (next.sort) url.searchParams.set('sort', next.sort)
    // null, not history.state: Next patches replaceState to keep its router
    // in step, but skips any state already carrying its own marker - and
    // then the next router.refresh() put the old tab back in the URL.
    window.history.replaceState(null, '', url)
  }

  return (
    <section className="mt-8">
      <div
        role="tablist"
        aria-label={t('shelf.tabsLabel')}
        className="-mx-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-rule px-5 [scrollbar-width:none] sm:mx-0 sm:px-0"
      >
        {TABS.map((id) => {
          const selected = id === tab
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={deleting}
              onClick={() => {
                setTab(id)
                remember({ tab: id })
                // Not offered on Want to read: those are not books yet.
                if (id === 'want') stopSelecting()
              }}
              className={`press -mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 font-text text-[0.9375rem] disabled:opacity-50 ${focusRing} ${
                selected ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-soft hover:text-ink'
              }`}
            >
              {t(`shelf.tabs.${id}`)} <span className="font-band text-[0.8125rem] font-normal tnum text-ink-faint">{counts[id]}</span>
            </button>
          )
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {tab !== 'want' ? (
          <>
            <div className="relative min-w-0 flex-1 basis-40 sm:max-w-xs">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('shelf.searchPlaceholder')}
                aria-label={t('shelf.searchPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                className={`${CONTROL} w-full pl-8 pr-3 placeholder:text-ink-faint`}
              />
            </div>
            <select
              aria-label={t('shelf.sortLabel')}
              value={sort}
              onChange={(e) => {
                const next = e.target.value as LibrarySort
                setSort(next)
                remember({ sort: next })
              }}
              className={`${CONTROL} px-3`}
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`shelf.sorts.${s}`)}
                </option>
              ))}
            </select>
          </>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto sm:justify-end">
          {tab !== 'want' && books.length > 0 ? (
            <button
              type="button"
              aria-pressed={selecting}
              disabled={deleting}
              onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              className={`${BUTTON} ${selecting ? 'bg-ink text-ground' : 'text-ink-soft hover:bg-ground-sunk hover:text-ink'}`}
            >
              <CheckSquare aria-hidden className="h-4 w-4" />
              {t('shelf.select')}
            </button>
          ) : null}
          <AddEpubButton align="end" />
        </div>
      </div>

      <div role="tabpanel" aria-label={t(`shelf.tabs.${tab}`)}>
        {tab === 'want' ? (
          <WantToReadGrid books={want} />
        ) : view.length === 0 ? (
          <p className="mt-10 font-text text-[1.0625rem] leading-relaxed text-ink-soft">
            {search.trim()
              ? t('shelf.noMatch', { query: search.trim() })
              : tab === 'finished'
                ? t('shelf.emptyFinished')
                : t('shelf.emptyAll')}
          </p>
        ) : (
          <div className="cover-shelf shelf-board m-stagger mt-8">
            {view.map((book, i) => (
              <BookCard
                key={book.id}
                order={i}
                {...book.card}
                selecting={selecting}
                selected={selected.has(book.id)}
                onToggle={() => toggle(book.id)}
              />
            ))}
          </div>
        )}
      </div>

      {selecting ? (
        <SelectBar
          selected={chosen}
          titles={titles}
          onSelectAll={() => setSelected(new Set(view.map((b) => b.id)))}
          onCancel={stopSelecting}
          onBusyChange={setDeleting}
          onDeleted={(ids) => {
            setDeleted((prev) => new Set([...prev, ...ids]))
            setSelected((prev) => {
              const next = new Set(prev)
              for (const id of ids) next.delete(id)
              return next
            })
          }}
        />
      ) : null}
    </section>
  )
}
