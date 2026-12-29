import { create } from 'zustand'

/**
 * Scroll or Pages: how a book is shown.
 *
 * The account holds the default every book opens in (chosen at first
 * sign-in, changeable in Settings); switching view inside a book is kept
 * for that book, in this browser. `pages` is whether Pages is actually
 * showing - the choice, on a screen wide enough for a spread (Pages does
 * not exist below the md breakpoint at all).
 */
export type ReaderView = 'scroll' | 'pages'

/**
 * What Pages shows on a screen wide enough for two: one page or a spread.
 * One choice per browser; a phone always has one page.
 */
export type PagesLayout = 'single' | 'double'
const LAYOUT_KEY = 'reader:pages-layout'

function readLayout(): PagesLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'single' ? 'single' : 'double'
  } catch {
    return 'double'
  }
}

/** Storage keys are a compatibility contract: never derived from the brand. */
const bookKey = (bookId: string) => `reader:view:${bookId}`
/**
 * Before the account default existed, one choice per browser for every
 * book. Still honoured where the account has no default to give.
 */
const LEGACY_KEY = 'reader:view'

function read(key: string): ReaderView | null {
  try {
    const v = localStorage.getItem(key)
    return v === 'pages' || v === 'scroll' ? v : null
  } catch {
    return null
  }
}

/** The book's own choice, else the account's, else this browser's old one. */
export function resolveView(bookId: string | null, accountDefault: ReaderView | null): ReaderView {
  return (bookId ? read(bookKey(bookId)) : null) ?? accountDefault ?? read(LEGACY_KEY) ?? 'scroll'
}

export const useReaderView = create<{
  view: ReaderView
  layout: PagesLayout
  setLayout: (layout: PagesLayout) => void
  /** The choice, and a screen wide enough to honour it. */
  pages: boolean
  /** The book open, and the account's default view (null until chosen). */
  bookId: string | null
  accountDefault: ReaderView | null
  /** Switches this book only. */
  setView: (view: ReaderView) => void
  setPages: (pages: boolean) => void
  /** In Pages: the chapter showing, the spread, and how many it has. */
  position: { chapterId: string; spread: number; spreads: number } | null
  setPosition: (position: { chapterId: string; spread: number; spreads: number } | null) => void
  /** Says which book is open and how the account opens books. */
  configure: (bookId: string, accountDefault: ReaderView | null) => void
  /** Read once on the client, after hydration. */
  load: () => void
}>((set, get) => ({
  view: 'scroll',
  layout: 'double',
  setLayout: (layout) => {
    try {
      localStorage.setItem(LAYOUT_KEY, layout)
    } catch {
      // A private window keeps the choice for this visit only.
    }
    set({ layout })
  },
  pages: false,
  bookId: null,
  accountDefault: null,
  setView: (view) => {
    const { bookId } = get()
    if (bookId) {
      try {
        localStorage.setItem(bookKey(bookId), view)
      } catch {
        // A private window keeps the choice for this visit only.
      }
    }
    set({ view })
  },
  setPages: (pages) => set({ pages }),
  position: null,
  setPosition: (position) => set({ position }),
  configure: (bookId, accountDefault) => set({ bookId, accountDefault, view: resolveView(bookId, accountDefault) }),
  load: () => set({ view: resolveView(get().bookId, get().accountDefault), layout: readLayout() }),
}))

/**
 * Keeps `pages` true exactly while the choice is Pages. On a phone that is
 * one page at a time (globals.css narrows the columns); from md up, a spread.
 */
export function watchReaderView(): () => void {
  const store = useReaderView.getState()
  store.load()
  const update = () => useReaderView.getState().setPages(useReaderView.getState().view === 'pages')
  update()
  const unsubscribe = useReaderView.subscribe((s, prev) => {
    if (s.view !== prev.view) update()
  })
  return () => {
    unsubscribe()
    // The store outlives the reader. Left true, the next book's Pages
    // mounted in the same commit as its article, before the article's ref
    // was attached, found no article and laid nothing out: the book opened
    // in Scroll under a Pages page indicator. Reset, the next reader starts
    // in Scroll for one commit and turns Pages on once its article exists.
    useReaderView.setState({ pages: false, position: null })
  }
}
