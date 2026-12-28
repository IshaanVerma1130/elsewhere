'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { usePathname } from 'next/navigation'
import { usePlayerStore } from '@/stores/playerStore'
import { chapterAt } from '@/lib/reader/chapter-position'
import { LocalAudioProvider } from './LocalAudio'
import { PlayerBar } from './PlayerBar'

/** Pages that have a transport of their own, or none to give: the bar stays away. */
function withoutBar(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname.startsWith('/settings') ||
    pathname.startsWith('/try') ||
    pathname.startsWith('/signin')
  )
}

/**
 * What is playing, named: the cover, the title, the chapter. The bar's own
 * controls say nothing about whose narration they are for, which is fine on
 * the book's page - the page says it - and wrong everywhere else.
 */
function NowPlaying() {
  const t = useTranslations('player')
  const book = usePlayerStore((s) => s.book)
  const chapter = usePlayerStore((s) => (s.book ? chapterAt(s.book.chapterStarts, s.chunkIndex)?.title : null))
  if (!book) return null
  return (
    <Link
      href={`/books/${book.bookId}`}
      className="mx-auto flex max-w-5xl items-center gap-3 px-4 pt-2 font-text text-xs text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus)] sm:px-5"
    >
      {book.coverId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/images/${book.coverId}`}
          alt=""
          className="h-8 w-[22px] shrink-0 rounded-cover border border-rule bg-ground-sunk object-cover"
        />
      ) : null}
      <span className="hidden shrink-0 font-text text-xs text-ink-faint sm:inline">
        {t('nowPlaying')}
      </span>
      <span className="min-w-0 truncate">
        <span className="font-semibold text-ink">{book.title}</span>
        {chapter ? <span aria-hidden> · </span> : null}
        {chapter ? <span>{chapter}</span> : null}
      </span>
    </Link>
  )
}

/**
 * The transport, mounted once in the root layout.
 *
 * It used to live on the book page, so leaving the page stopped the audio.
 * Here it outlives navigation, like the player of any music app: the reader
 * can go to the shelf, open another book to look at it, and the narration
 * carries on. The only thing that changes what it carries is a click on a
 * book's text (see BookSession.takeOver) - browsing never does.
 *
 * Keyed on the book, so a different book is a fresh bar: nothing of the old
 * book's audio buffers, sleep timer or position bookkeeping can leak into it.
 */
export function GlobalPlayer() {
  const book = usePlayerStore((s) => s.book)
  const entries = usePlayerStore((s) => s.entries)
  const pathname = usePathname()

  // A sign-out takes the layout's player with it; the next account must not
  // inherit the last one's book.
  useEffect(() => () => usePlayerStore.getState().unloadBook(), [])

  const onBookPage = book ? pathname === `/books/${book.bookId}` : false
  const hidden = withoutBar(pathname)

  // The last passage ended while the reader was somewhere else. The finish
  // panel belongs to the book's own page and will not be there to record it,
  // so it is recorded here, and the panel does not ambush them a day later.
  const justFinished = usePlayerStore((s) => s.justFinished)
  useEffect(() => {
    if (!justFinished || !book || onBookPage) return
    void fetch(`/api/books/${book.bookId}/finished`, { method: 'POST' }).catch(() => {})
    usePlayerStore.getState().clearFinished()
  }, [justFinished, book, onBookPage])

  // The bar floats over the page, so a page with no room of its own for it
  // (the shelf, the legal pages) is given some at the foot. A book page
  // (any book page) already reserves a screenful for it.
  const pad = Boolean(book) && !hidden && !pathname.startsWith('/books/')
  useEffect(() => {
    if (!pad) return
    document.documentElement.dataset.playerPad = ''
    return () => {
      delete document.documentElement.dataset.playerPad
    }
  }, [pad])

  if (!book) return null
  return (
    <LocalAudioProvider key={book.bookId} enabled bookId={book.bookId} providerId={book.providerId} fallbackVoiceId={book.initialVoiceId}>
      <PlayerBar
        key={book.bookId}
        entries={entries}
        providerId={book.providerId}
        initialVoiceId={book.initialVoiceId}
        bookId={book.bookId}
        chapterStarts={book.chapterStarts}
        initialPosition={book.initialPosition}
        autoplay={book.autoplay}
        revealed={!hidden}
        identity={onBookPage ? undefined : <NowPlaying />}
        // Where the reader is reading, Space pauses. On the shelf it scrolls.
        keys={pathname.startsWith('/books/')}
        media={{
          title: book.title,
          author: book.author,
          artworkUrl: book.coverId ? `/api/images/${book.coverId}` : null,
        }}
      />
    </LocalAudioProvider>
  )
}
