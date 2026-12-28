import { Check, Cloud, Laptop } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Ribbon } from '@/components/binding/Ribbon'
import { BookBoard } from './BookBoard'
import { CoverImage } from './CoverImage'
import { clothStyle, type ClothId } from '@/lib/cloth/swatches'
import { CardDelete } from './CardDelete'
import { CardRunBar } from './CardRunBar'
import { OpenBook } from './OpenBook'
import type { Translator } from '@/i18n/types'

/**
 * What a book's state is, in a word. Colour is not used: the shelf's colour
 * is the books' own cloth, and a state shown only as a hue would vanish in
 * greyscale. Ready says nothing - a book on the shelf is ready by default,
 * and a word under every cover would be noise.
 */
const STATE_WORD: Record<string, 'preparing' | 'paused' | 'failed' | null> = {
  ready: null,
  uploaded: 'preparing',
  parsing: 'preparing',
  quota_exhausted: 'paused',
  failed: 'failed',
}

/** Minutes, or hours and minutes. Seconds are noise at shelf distance. */
export function formatLeft(ms: number, t: Translator): string {
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) return t('card.minutes', { minutes: mins })
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? t('card.hours', { hours: h }) : t('card.hoursMinutes', { hours: h, minutes: m })
}

/** Which browser (or the cloud) holds this book's audio. Said in words in the Studio. */
function HomeGlyph({ home }: { home?: 'cloud' | 'device' | null }) {
  if (!home) return null
  const Icon = home === 'cloud' ? Cloud : Laptop
  return <Icon aria-hidden className="h-3 w-3 shrink-0 text-ink-faint" />
}

export type BookCardData = {
  id: string
  title: string
  author: string | null
  /** How long the book is, in the book's own terms. */
  chapterCount: number
  status: string
  cloth: ClothId
  /** The book's own cover, when the file carried one. */
  coverImageId?: string | null
  /** Set once the reader reached the end. Outranks status. */
  finishedAt?: Date | string | null
  /** Where this reader left off, when they have started it. */
  resume?: {
    chapterTitle: string | null
    remainingMs: number | null
    /** Position through the text, 0-1, when the server can compute it. */
    through?: number
  }
  /** Started and not finished: the ribbon is in it. */
  inProgress?: boolean
  /** Where the book's audio lives; nothing until a first run chose. */
  audioHome?: 'cloud' | 'device' | null
  /** A live storage reservation: promised space, drawn hatched. */
  reserved?: boolean
}

/** The book's state as the card's name carries it, for a screen reader and a page search. */
export function stateOf(book: Pick<BookCardData, 'status' | 'finishedAt' | 'inProgress'>, t: Translator): string | null {
  if (book.finishedAt) return t('card.finished')
  if (book.inProgress) return t('card.inProgress')
  const word = STATE_WORD[book.status]
  return word ? t(`card.${word}`) : book.status === 'ready' ? null : book.status
}

export function bookLabel(
  book: Pick<BookCardData, 'title' | 'author' | 'status' | 'finishedAt' | 'inProgress'>,
  t: Translator,
): string {
  const state = stateOf(book, t)
  return t('card.label', {
    title: book.title,
    hasAuthor: book.author ? 'yes' : 'no',
    author: book.author ?? '',
    hasState: state ? 'yes' : 'no',
    state: state ?? '',
  })
}

/**
 * One book standing on the shelf: its cover at the shelf's one scale (its
 * own art, or its cloth binding), and beneath the board its title, author
 * and where it stands. A book in progress has the ribbon in it, showing
 * below its foot across the board.
 */
export function BookCard({
  order = 0,
  selecting = false,
  selected = false,
  onToggle,
  ...book
}: BookCardData & {
  /** Place on the shelf, for the arrival stagger. */
  order?: number
  /** Select mode: the card is a toggle, not a link, and its own delete is hidden. */
  selecting?: boolean
  selected?: boolean
  onToggle?: () => void
}) {
  const t = useTranslations('library')
  const { id, title, author, chapterCount, cloth, coverImageId, finishedAt, resume, inProgress, audioHome, reserved } = book
  const meta = finishedAt
    ? t('card.finished')
    : inProgress && resume && typeof resume.remainingMs === 'number' && resume.remainingMs > 0
      ? t('card.timeLeft', { time: formatLeft(resume.remainingMs, t) })
      : STATE_WORD[book.status]
        ? t(`card.${STATE_WORD[book.status]}`)
        : t('card.chapters', { count: chapterCount })

  const face = (
    <>
      <BookBoard cloth={cloth}>
        <CoverImage imageId={coverImageId} title={title} author={author} cloth={cloth} />
        {reserved ? <span aria-hidden className="band-hatch absolute inset-x-0 bottom-0 h-[2px]" /> : null}
        <CardRunBar bookId={id} />
      </BookBoard>
      {/* The ribbon left in the book: it hangs out of the foot of the
          pages, across the board, in the book's own cloth. */}
      {inProgress ? (
        <span className="cloth pointer-events-none absolute right-[14%] top-[calc(var(--cover-h)-0.75rem)]" style={clothStyle(cloth)}>
          <Ribbon className="h-7 w-[0.6rem]" />
        </span>
      ) : null}
      <div className="mt-[calc(var(--shelf-gap-below))] w-[var(--cover-w)]">
        <p className="line-clamp-2 font-text text-[0.9375rem] font-semibold leading-[1.3] text-ink [overflow-wrap:anywhere]">{title}</p>
        <p className="mt-0.5 truncate font-text text-[0.8125rem] leading-snug text-ink-soft">{author ?? t('card.unknownAuthor')}</p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate font-text text-[0.8125rem] leading-snug text-ink-faint">
          <HomeGlyph home={audioHome} />
          <span className="truncate font-text text-[0.75rem] tnum">{meta}</span>
        </p>
      </div>
    </>
  )

  return (
    <div className="group relative h-[var(--shelf-pitch-item)]" style={{ '--i': order } as React.CSSProperties}>
      {selecting ? null : <CardDelete bookId={id} title={title} />}
      {selecting ? (
        <span
          aria-hidden
          className={`pointer-events-none absolute right-2 top-2 z-10 grid h-6 w-6 place-items-center rounded-full border-2 transition-colors duration-150 ${
            selected ? 'border-ground bg-ink text-ground' : 'border-ground bg-ground/70 text-transparent'
          }`}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      ) : null}
      {selecting ? (
        // A button, so Space and Enter toggle it as the platform does.
        <button
          type="button"
          aria-pressed={selected}
          aria-label={bookLabel(book, t)}
          onClick={onToggle}
          className={`group/link relative block text-left focus-visible:outline-none ${
            selected ? '[&_[data-cover]]:outline [&_[data-cover]]:outline-2 [&_[data-cover]]:outline-offset-2 [&_[data-cover]]:outline-ink' : 'opacity-75'
          }`}
        >
          {face}
        </button>
      ) : (
        <OpenBook href={`/books/${id}`} aria-label={bookLabel(book, t)} className="group/link relative block focus-visible:outline-none">
          {face}
        </OpenBook>
      )}
    </div>
  )
}
