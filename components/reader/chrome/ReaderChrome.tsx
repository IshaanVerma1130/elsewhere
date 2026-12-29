'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ArrowLeft, Bookmark, BookMarked, Headphones, ListTree, Menu, NotebookPen, X } from 'lucide-react'
import { RunningChapter } from '@/components/chrome/RunningChapter'
import type { ReaderChapter } from '@/components/reader/ReaderPane'
import type { ChapterStart } from '@/lib/reader/chapter-position'
import type { ReadingSettings } from '@/lib/reading-settings'
import type { ExportMeta } from '@/lib/audio/export'
import { useReaderChrome } from '@/stores/readerChromeStore'
import { useBarVisibility } from '@/hooks/useBarVisibility'
import { useDismissFirst } from '@/hooks/useDismissFirst'
import { usePagePlayer } from '@/components/player/ViewedBook'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { bookPosition } from '@/lib/player/timeline'
import { BookmarkButton } from '@/components/reader/BookmarkButton'
import { useKeepReadingPlace } from '@/hooks/useKeepReadingPlace'
import { ContentsPanel } from './ContentsPanel'
import { NotesPanel, useNotesCount } from './NotesPanel'
import { BookmarksPanel, useBookmarkCount } from './BookmarksPanel'
import { SettingsPanel } from './SettingsPanel'
import { PageIndicator } from './PageIndicator'
import { useColumnBox } from '@/hooks/useColumnBox'
import { clothForTitle, clothStyle, type ClothId } from '@/lib/cloth/swatches'
import type { OutlineChapter } from '@/lib/reader/page-count'
import { useReaderView } from '@/stores/readerViewStore'

const EMPTY_ENTRIES: never[] = []
const NO_OUTLINE: OutlineChapter[] = []
const NO_PAGES: string[] = []
/** How long the phone's ✕ stays after a tap on the text, if nothing else happens. */
const X_LINGER_MS = 4000

/* Text buttons, not boxes: the bar is a row of words on the page's own
   ground, and only the one in use takes a fill. */
const PILL =
  'press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2.5 font-text text-[13px] text-ink-soft transition-colors hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] aria-expanded:bg-ground-sunk aria-expanded:text-ink'
/* The phone menu: one Liquid Glass capsule per row, stacked, as in Apple Books. */
const MENU_ROW =
  'glass press flex h-12 w-full items-center justify-between gap-6 whitespace-nowrap px-5 font-text text-[0.9375rem] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Everything on the reading page that is not the book: a faint running
 * head, and the controls - out of the way until asked for.
 *
 * On a wide screen with a mouse, a bar that fades in when the pointer comes
 * to the top, the page scrolls up, or Esc is pressed. On a phone, or any
 * touch screen, a round menu button in the corner, and a ✕ back to the
 * Library that a tap on the text brings up. Nothing here ever displaces
 * the text; it all floats over it.
 */
export function ReaderChrome({
  title,
  chapters,
  starts,
  meta,
  reading,
  upgradeBookId,
  themesTour = false,
  onAudio,
  outline = NO_OUTLINE,
  cloth,
  openingPages = false,
  foldedPages = NO_PAGES,
}: {
  /** Each chapter's length and headings, for the page indicator. */
  outline?: OutlineChapter[]
  /** The book's binding: the ribbon takes it. Absent, the title's. */
  cloth?: ClothId
  /** The book has opening pages: Contents offers them. */
  openingPages?: boolean
  /** The printed pages that are in the opening pages, which the reader keeps folded away. */
  foldedPages?: string[]
  title: string
  chapters: ReaderChapter[]
  starts: ChapterStart[]
  meta: ExportMeta
  reading: ReadingSettings
  /** Set on a book that can take Upgrade formatting: Aa offers it. */
  upgradeBookId?: string
  /** The Themes & settings panel has a tour this account has not seen. */
  themesTour?: boolean
  onAudio: () => void
}) {
  const t = useTranslations('reader')
  const barRef = useRef<HTMLElement | null>(null)
  const pagesView = useReaderView((s) => s.pages)
  // The chrome is laid on the column's edges, wherever the column is.
  useColumnBox()
  // Marks the page as a reader, so the transport docks at the column's left.
  useEffect(() => {
    document.documentElement.setAttribute('data-reader-page', '')
    return () => document.documentElement.removeAttribute('data-reader-page')
  }, [])
  const [shown] = useBarVisibility(barRef)
  const panel = useReaderChrome((s) => s.panel)
  const open = useReaderChrome((s) => s.open)
  const close = useReaderChrome((s) => s.close)
  const resting = useReaderChrome((s) => s.resting)
  const notes = useNotesCount(starts)
  const bookmarks = useBookmarkCount(starts)
  useKeepReadingPlace(starts)
  const chunkIndex = usePagePlayer((s) => s.chunkIndex)
  const offsetMs = usePagePlayer((s) => s.offsetMs)
  const timeline = useLocalTimeline(useBookEntriesValue(EMPTY_ENTRIES))
  const through = bookPosition(timeline, chunkIndex, offsetMs)

  // Phone: a plain tap on the text brings up the way out, as Apple Books
  // does. Not a tap on a link, a button or a mark, and not the end of a
  // text selection - those are already doing something.
  const [xShown, setXShown] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null
      if (!t?.closest('#reading-root') || t.closest('a,button,input,[data-mark]')) return
      if (window.getSelection()?.toString()) return
      setXShown((v) => !v)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setXShown(false), X_LINGER_MS)
    }
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      if (timer) clearTimeout(timer)
    }
  }, [])

  // A click on the book while a popup is open only closes the popup.
  useDismissFirst()

  // The phone's menu closes on a press anywhere outside it, like any menu.
  const menuRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (panel !== 'menu') return
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [panel, close])

  // The store outlives the page: a panel left open here must not be open
  // on the next book the reader opens.
  useEffect(() => () => useReaderChrome.getState().close(), [])

  // The menu stays mounted for its exit, so closing folds it back into the
  // button instead of cutting it out mid-frame. The timer covers an exit
  // whose animationend never comes (a hidden tab).
  const menuOpen = panel === 'menu'
  const [menuMounted, setMenuMounted] = useState(menuOpen)
  if (menuOpen && !menuMounted) setMenuMounted(true)
  useEffect(() => {
    if (menuOpen || !menuMounted) return
    const timer = setTimeout(() => setMenuMounted(false), 200)
    return () => clearTimeout(timer)
  }, [menuOpen, menuMounted])

  const notesLabel = notes ? t('chrome.notesCount', { count: notes }) : t('chrome.notes')
  const bookmarksLabel = bookmarks ? t('chrome.bookmarksCount', { count: bookmarks }) : t('chrome.bookmarks')

  return (
    <div className="cloth contents" style={clothStyle(cloth ?? clothForTitle(title)) as React.CSSProperties}>
      {/* The running head: the book and the chapter on screen, faint, always
          there - the one thing a printed page keeps at the top. Literata,
          sentence case, centred on the column. */}
      <p
        aria-hidden
        className="reader-head pointer-events-none fixed top-0 z-20 flex items-center justify-center gap-2.5 bg-[linear-gradient(to_bottom,var(--ground)_55%,transparent)] pb-5 pt-3.5 font-[family-name:var(--font-literata)] text-[13px] italic text-ink-faint"
      >
        <span className="hidden max-w-[45%] truncate md:block">{title}</span>
        <span aria-hidden className="reader-head-sep hidden text-rule-strong md:block">·</span>
        <span className="min-w-0 max-w-full truncate not-italic md:max-w-[55%]">
          <RunningChapter starts={starts} />
        </span>
      </p>

      {/* The bar. Faded and inert to the pointer while hidden, never
          display:none - a keyboard can always tab into it, and it shows
          when it does (useBarVisibility). */}
      <nav
        ref={barRef}
        aria-label={t('chrome.bar')}
        data-shown={shown}
        className="reader-bar fixed inset-x-0 top-0 z-30 hidden h-12 border-b border-rule bg-ground md:pointer-fine:block"
      >
        {/* On the column's own edges, never the window's. */}
        <div className="reader-bar-row absolute inset-y-0 flex items-center gap-2">
        <Link href="/library" className={PILL}>
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
          {t('chrome.library')}
        </Link>
        <button
          type="button"
          data-tour="menu"
          aria-label={t('chrome.contents')}
          aria-expanded={panel === 'contents'}
          onClick={() => open('contents')}
          className={PILL}
        >
          <ListTree aria-hidden className="h-3.5 w-3.5" />
          {t('chrome.contents')}
        </button>
        <button
          type="button"
          aria-label={notesLabel}
          aria-expanded={panel === 'notes'}
          onClick={() => open('notes')}
          className={PILL}
        >
          <NotebookPen aria-hidden className="h-3.5 w-3.5" />
          {t('chrome.notes')}
          {notes ? <span className="text-ink-faint tnum">{notes}</span> : null}
        </button>
        <button
          type="button"
          aria-label={bookmarksLabel}
          aria-expanded={panel === 'bookmarks'}
          onClick={() => open('bookmarks')}
          className={PILL}
        >
          <BookMarked aria-hidden className="h-3.5 w-3.5" />
          {t('chrome.bookmarks')}
          {bookmarks ? <span className="text-ink-faint tnum">{bookmarks}</span> : null}
        </button>
        <p className="flex min-w-0 flex-1 items-center justify-center gap-2.5 font-[family-name:var(--font-literata)] text-[13px] text-ink-soft">
          <span className="max-w-[45%] truncate italic">{title}</span>
          <span aria-hidden className="reader-head-sep text-rule-strong">·</span>
          <span className="min-w-0 max-w-[55%] truncate">
            <RunningChapter starts={starts} />
          </span>
        </p>
        <BookmarkButton className={`${PILL} px-2.5`} />
        <button
          type="button"
          aria-label={t('chrome.themesSettings')}
          aria-expanded={panel === 'settings'}
          onClick={() => open('settings')}
          className={`${PILL} px-2.5`}
        >
          <span aria-hidden className="font-text text-sm">
            Aa
          </span>
        </button>
        <button type="button" aria-label={t('chrome.audio')} onClick={onAudio} className={PILL}>
          <Headphones aria-hidden className="h-3.5 w-3.5" />
          {t('chrome.audio')}
        </button>
        </div>
      </nav>

      {/* Scroll: the foot band itself, the page's ground drawn under the
          player and the menu button, so the text runs out above them rather
          than under them. Nothing the reader taps may sit on the words;
          Pages keeps its text above the band by its own box.

          It takes the pointer, too: the words under it are covered, and a
          click that went through played or selected text nobody could see.
          A wheel or a swipe on it still scrolls the page - a fixed box that
          scrolls nothing of its own hands the scroll to the document. */}
      {pagesView ? null : (
        <div
          aria-hidden
          data-chrome
          className="reader-foot-band fixed inset-x-0 bottom-0 z-20"
        />
      )}

      {/* The foot band's centre: where the reader is, and the way to anywhere. */}
      {/* Pages only: in Scroll the scroll bar already says where you are. */}
      {pagesView ? (
        <div data-chrome className="reader-foot-centre fixed bottom-[var(--float-bottom)] z-30">
          <PageIndicator outline={outline} folded={foldedPages} />
        </div>
      ) : null}

      {/* A phone's page number, above the player: "271" while reading, "271 of
          847" while the bar is down. The foot band's centre has no room there. */}
      {pagesView ? (
        <div data-chrome className="reader-foot-number fixed z-30">
          <PageIndicator outline={outline} folded={foldedPages} plain full={shown || xShown} />
        </div>
      ) : null}

      {/* Phone and touch: the way back to the shelf, shown when the bar would
          be - on a scroll up, on arrival - and after a tap on the text. */}
      <Link
        href="/library"
        data-shown={shown || xShown}
        className="reader-x fixed left-4 top-[max(0.5rem,env(safe-area-inset-top))] z-30 inline-flex h-9 items-center gap-1.5 glass pl-2.5 pr-3.5 font-text text-[13px] font-medium md:pointer-fine:hidden"
      >
        <ArrowLeft aria-hidden className="h-4 w-4" />
        {t('chrome.library')}
      </Link>

      {/* Phone and touch: one round button, and the menu stacked above it. */}
      <div ref={menuRef} className="fixed bottom-[var(--float-bottom)] right-4 z-40 flex flex-col items-end gap-2 md:pointer-fine:hidden">
        {menuMounted ? (
          <ul
            aria-label={t('chrome.menuList')}
            data-dismissable
            inert={!menuOpen}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget && !menuOpen) setMenuMounted(false)
            }}
            // Grows up out of the button it belongs to: it used to drop from
            // its top edge, so the rows slid toward the button they had just
            // come from.
            className={`${menuOpen ? 'm-glass-up' : 'm-glass-down'} flex min-w-[16rem] flex-col gap-1.5`}
          >
            <li>
              <button type="button" onClick={() => open('contents')} className={MENU_ROW}>
                {t('chrome.contents')}
                {through !== null ? <span className="text-ink-faint tnum">{t('chrome.contentsPercent', { percent: Math.round(through * 100) })}</span> : null}
                <ListTree aria-hidden className="h-4 w-4 text-ink-soft" />
              </button>
            </li>
            <li>
              <BookmarkButton onDone={close} className={MENU_ROW}>
                {(marked) => (
                  <>
                    {marked ? t('bookmarkButton.remove') : t('bookmarkButton.add')}
                    <Bookmark aria-hidden className="h-4 w-4 text-ink-soft" fill={marked ? 'currentColor' : 'none'} />
                  </>
                )}
              </BookmarkButton>
            </li>
            <li>
              <button type="button" onClick={() => open('bookmarks')} className={MENU_ROW}>
                {t('chrome.bookmarks')}
                {bookmarks ? <span className="text-ink-faint tnum">{bookmarks}</span> : null}
                <BookMarked aria-hidden className="h-4 w-4 text-ink-soft" />
              </button>
            </li>
            <li>
              <button type="button" onClick={() => open('notes')} className={MENU_ROW}>
                {t('notes.title')}
                {notes ? <span className="text-ink-faint tnum">{notes}</span> : null}
                <NotebookPen aria-hidden className="h-4 w-4 text-ink-soft" />
              </button>
            </li>
            <li>
              <button type="button" onClick={() => open('settings')} className={MENU_ROW}>
                {t('chrome.themesSettings')}
                <span aria-hidden className="font-text text-sm text-ink-soft">
                  Aa
                </span>
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => {
                  close()
                  onAudio()
                }}
                className={MENU_ROW}
              >
                {t('chrome.audio')}
                <Headphones aria-hidden className="h-4 w-4 text-ink-soft" />
              </button>
            </li>
          </ul>
        ) : null}
        <button
          type="button"
          data-tour="menu"
          aria-label={menuOpen ? t('chrome.closeMenu') : t('chrome.menu')}
          aria-expanded={menuOpen}
          onClick={() => (menuOpen ? close() : open('menu'))}
          // Sinks with the player's pill, and comes back with a touch -
          // which also opens the menu, unlike the pill's first tap.
          data-resting={resting && !menuOpen ? true : undefined}
          onPointerDown={() => useReaderChrome.getState().setResting(false)}
          className="glass press grid h-11 w-11 place-items-center transition-opacity duration-700 ease-[var(--ease-out)] data-[resting]:opacity-20 data-[resting]:duration-1000 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          {/* Both glyphs in one cell, trading places with a turn and a fade
              rather than swapping in a single frame. */}
          <Menu
            aria-hidden
            className={`col-start-1 row-start-1 h-5 w-5 transition-[opacity,rotate] duration-[var(--dur-state)] ease-[var(--ease-out)] ${menuOpen ? 'rotate-90 opacity-0' : ''}`}
          />
          <X
            aria-hidden
            className={`col-start-1 row-start-1 h-5 w-5 transition-[opacity,rotate] duration-[var(--dur-state)] ease-[var(--ease-out)] ${menuOpen ? '' : '-rotate-90 opacity-0'}`}
          />
        </button>
      </div>

      <ContentsPanel chapters={chapters} starts={starts} openingPages={openingPages} />
      <NotesPanel starts={starts} meta={meta} />
      <BookmarksPanel starts={starts} />
      <SettingsPanel initial={reading} upgradeBookId={upgradeBookId} tour={themesTour} />
    </div>
  )
}
