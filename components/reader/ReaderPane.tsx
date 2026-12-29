import { memo, useCallback, useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import {
  layoutChapter,
  markRuns,
  orphanBlocks,
  type LaidOutBlock,
  type Piece,
} from '@/lib/reader/layout'
import { blockText, figureReferences, pairCaptions } from '@/lib/reader/figures'
import { findUrls } from '@/lib/reader/links'
import { CodeBlock } from './CodeBlock'
import { TableBlock } from './TableBlock'
import { MathView } from './MathView'
import { BookNote } from './BookNote'
import type { LinkRange, MathRange, NoteRange, TableData } from '@/lib/db/schema'
import { cancelGlide, glideToElement } from '@/lib/reader/glide'
import { chunkOffsetAt } from '@/lib/reader/chunk-range'
import { useChunkBars } from '@/hooks/useChunkBars'
import { NoteAnchor } from './NoteAnchor'
import { useReaderStore } from '@/stores/readerStore'
import { goToPlace } from '@/lib/reader/places'
import { cleanBookCss } from '@/lib/book/css-clean'
import { HtmlChapter } from './HtmlChapter'
import { useHalo } from './halo-context'
import { ImageZoom } from './ImageZoom'
import { Pages } from './Pages'
import { useReaderView, watchReaderView } from '@/stores/readerViewStore'

export type SentenceOffset = { start: number; end: number }

export type ReaderChapter = {
  id: string
  index: number
  title: string
  /** Nesting level from the book's contents list; 0 is top level. */
  depth?: number
  /**
   * Where this sits relative to the book. `back` - an index, sources, a
   * licence - is read but never narrated, so it gets no play control at
   * all: a disabled one says "no generated audio yet", and there is no
   * yet about it.
   */
  matter?: 'body' | 'front' | 'back'
  /**
   * The chapter's own markup, cleaned at upload (lib/book/clean.ts). Shown
   * as the book set it when present and its walk matches the chunks;
   * otherwise the chapter reads from its blocks.
   */
  html?: string | null
  /**
   * Set while the page does not hold this chapter yet: its length in
   * characters, no markup and no passages. It is shown as blank space of
   * about its height until useLazyChapters brings it in.
   */
  pendingChars?: number
}

export type ReaderChunk = {
  id: string
  chapterId: string
  index: number
  rawText: string
  sentenceOffsets?: SentenceOffset[]
  /** Where this chunk sits in its chapter's text; blocks index the same way. */
  charStart?: number
  charEnd?: number
}

export type MarkKind = 'em' | 'strong' | 'code' | 'sup' | 'sub' | 'smallcaps' | 'underline' | 'strike' | 'small' | 'br'
export type BlockKind = 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'blockquote' | 'hr' | 'figure' | 'code' | 'table'

/** A run of a chapter, with any picture already resolved to something servable. */
export type ReaderBlock = {
  kind: BlockKind
  start: number
  end: number
  marks: { start: number; end: number; kind: MarkKind }[]
  ordered?: boolean
  href?: string
  imageId?: string | null
  /** For `code`: the listing as printed. Absent, the spine's own words stand in. */
  code?: string
  lang?: string
  align?: 'center' | 'right'
  table?: TableData
  boxed?: boolean
  indent?: boolean
  term?: boolean
  maths?: MathRange[]
  notes?: NoteRange[]
  links?: LinkRange[]
  endMark?: string
}

/** A mark the reader made, in the coordinates the database keeps it in. */
export type ReaderMark = {
  id: string
  chunkId: string
  start: number
  end: number
  colour: 'yellow' | 'green' | 'blue' | 'pink' | 'purple'
  style: 'highlight' | 'underline' | 'both'
  note?: string | null
  /** Client only: just made or changed, and drawing in. Never persisted. */
  fresh?: boolean
}

const MARK_WASH: Record<ReaderMark['colour'], string> = {
  yellow: 'bg-mark-yellow',
  green: 'bg-mark-green',
  blue: 'bg-mark-blue',
  pink: 'bg-mark-pink',
  purple: 'bg-mark-purple',
}

/** The underline's colour, handed to .mark-rule as a variable. */
const MARK_RULE: Record<ReaderMark['colour'], string> = {
  yellow: '[--mark-line:var(--mark-yellow-line)]',
  green: '[--mark-line:var(--mark-green-line)]',
  blue: '[--mark-line:var(--mark-blue-line)]',
  pink: '[--mark-line:var(--mark-pink-line)]',
  purple: '[--mark-line:var(--mark-purple-line)]',
}

const MARK_LINE: Record<ReaderMark['colour'], string> = {
  yellow: 'decoration-mark-yellow-line',
  green: 'decoration-mark-green-line',
  blue: 'decoration-mark-blue-line',
  pink: 'decoration-mark-pink-line',
  purple: 'decoration-mark-purple-line',
}

/**
 * Emphasis, the narration, and the reader's own marks, as one set of
 * ranges over one string.
 *
 * All three go through the same machinery rather than being layered: a
 * highlight can start mid-sentence, end inside an italic, and be the
 * line currently being read, all at once. Applied separately, whichever
 * ran last would own the DOM and the other two would vanish.
 */
type RunKind = MarkKind | 'active' | `mark:${string}` | `ref:${string}` | `url:${string}` | `math:${number}` | `fn:${number}` | `go:${number}:${number}`

/**
 * A link in the prose: "Fig 4.11", pointing at the figure's element id, or
 * a web address written out in the text (`external`), pointing at itself.
 */
type FigureRef = { start: number; end: number; target: string; external?: boolean }

/**
 * A web address in the text opens in a new tab, and only that: stopped
 * here so the click does not also seek the book to this passage.
 */
function stopSeek(event: MouseEvent<HTMLAnchorElement>) {
  event.stopPropagation()
}

/**
 * Follows a link to another place in the book: the passage it lands in,
 * glided to and flashed, the way the notes index jumps to a mark.
 *
 * Every passage carries `data-at`, its offset into its chapter, so the
 * place is the last passage starting at or before the link's offset. The
 * narration stops following first, or it would glide straight back.
 */
function followBookLink(event: MouseEvent<HTMLAnchorElement>) {
  event.stopPropagation()
  const link = event.currentTarget
  if (!document.getElementById(`chapter-${link.dataset.chapter}`)) return
  event.preventDefault()
  goToPlace(Number(link.dataset.chapter), Number(link.dataset.at))
}

/**
 * Takes the reader to the figure the prose just named.
 *
 * Following the narration is switched off first, or the next sentence
 * would glide the page straight back down - and with it off, the pill that
 * leads back to the narration appears, which is the way back from here.
 * The passage around the link plays on click; stopping the event here is
 * what keeps a click on "Fig 4.11" from also seeking the book.
 */
function followFigureRef(event: MouseEvent<HTMLAnchorElement>) {
  event.stopPropagation()
  const id = event.currentTarget.getAttribute('href')?.slice(1)
  const figure = id ? document.getElementById(id) : null
  if (!figure) return
  event.preventDefault()
  cancelGlide()
  useReaderStore.getState().setFollowing(false)
  glideToElement(figure, 0.12)
  // Restarted rather than stacked, so a second click flashes again.
  figure.removeAttribute('data-flash')
  void figure.offsetWidth
  figure.setAttribute('data-flash', '')
  window.setTimeout(() => figure.removeAttribute('data-flash'), 1600)
}

/**
 * An end-of-proof or end-of-example mark, set against the right margin on
 * the block's last line as a printed book sets it. Generated content, so it
 * is no character in the text and the narrator never meets it.
 */
const END_MARK =
  "after:float-right after:ml-3 after:text-[0.8em] after:leading-[inherit] after:text-ink-faint after:content-[attr(data-end-mark)]"

/**
 * The text of one piece, marked up.
 *
 * Emphasis and the narration highlight go through the same range machinery
 * rather than being applied in two passes: both are "this stretch of
 * characters is special", they overlap freely, and handling them separately
 * would mean deciding which one gets to own the DOM.
 */
function PieceText({
  piece,
  blockMarks,
  activeSentence,
  isActiveChunk,
  sentenceOffsets,
  readerMarks = [],
  refs = [],
  maths = [],
  bookNotes = [],
  links = [],
  onOpenNote,
}: {
  piece: Piece
  blockMarks: { start: number; end: number; kind: MarkKind }[]
  maths?: MathRange[]
  bookNotes?: NoteRange[]
  links?: LinkRange[]
  activeSentence?: number
  isActiveChunk: boolean
  sentenceOffsets?: SentenceOffset[]
  readerMarks?: ReaderMark[]
  refs?: FigureRef[]
  onOpenNote?: (markId: string) => void
}) {
  const marks: { start: number; end: number; kind: RunKind }[] = [...blockMarks]
  maths.forEach((m, i) => marks.push({ start: m.start, end: m.end, kind: `math:${i}` }))
  // A zero-width range: no run carries it, but the run before it is cut
  // there, so the note's marker can follow exactly that run.
  bookNotes.forEach((n, i) => marks.push({ start: n.at, end: n.at, kind: `fn:${i}` }))
  for (const l of links) {
    if (l.href) marks.push({ start: l.start, end: l.end, kind: `url:${l.href}` })
    else if (l.chapter !== undefined && l.at !== undefined) marks.push({ start: l.start, end: l.end, kind: `go:${l.chapter}:${l.at}` })
  }
  for (const r of refs) marks.push({ start: r.start, end: r.end, kind: r.external ? `url:${r.target}` : `ref:${r.target}` })

  // The reader's marks are stored against the CHUNK; everything else here
  // is measured against the block. Same shift the narrated sentence uses.
  const toBlock = piece.offsetInBlock - piece.offsetInChunk
  for (const m of readerMarks) {
    marks.push({
      start: m.start + toBlock,
      end: m.end + toBlock,
      kind: `mark:${m.style}:${m.colour}:${m.id}:${m.fresh ? 1 : 0}` as RunKind,
    })
  }

  // The narrated sentence is measured against its CHUNK while marks are
  // measured against the BLOCK, and a piece can start partway into either.
  const sentence =
    isActiveChunk && activeSentence !== undefined && activeSentence >= 0
      ? sentenceOffsets?.[activeSentence]
      : undefined
  if (sentence) {
    const shift = piece.offsetInBlock - piece.offsetInChunk
    marks.push({ start: sentence.start + shift, end: sentence.end + shift, kind: 'active' })
  }

  // A noted mark gets one glyph, after the run it ends in - and only in the
  // piece it ends in, though a mark's run can be cut across several. Keyed
  // by where that run ends inside this piece: (start, end] so a mark ending
  // exactly on a piece's last character is this piece's, not the next one's.
  const anchorsAt = new Map<number, ReaderMark[]>()
  if (onOpenNote) {
    for (const m of readerMarks) {
      if (!m.note || !m.note.trim()) continue
      const at = m.end + toBlock - piece.offsetInBlock
      if (at <= 0 || at > piece.text.length) continue
      const list = anchorsAt.get(at)
      if (list) list.push(m)
      else anchorsAt.set(at, [m])
    }
  }
  let consumed = 0

  return (
    <>
      {markRuns(piece.text, marks, piece.offsetInBlock).flatMap((run, i) => {
        const before = consumed
        consumed += run.text.length
        const anchors = [...anchorsAt].filter(([at]) => at > before && at <= consumed).flatMap(([, ms]) => ms)
        const active = run.kinds.has('active')
        // A run can carry several marks - people overlap them - so the
        // last one applied wins: the wash and the rule are decided
        // separately, each by the latest mark on the run that carries it
        // (a 'both' mark carries both), which is what stacking a
        // highlighter and a pen over the same paper does. `data-mark`
        // still names the single latest mark overall, for the click
        // handler and the notes index's jump.
        const marked = [...run.kinds].filter((k): k is `mark:${string}` => k.startsWith('mark:'))
        const top = marked[marked.length - 1]?.split(':')
        const markId = top?.[3]
        const fresh = top?.[4] === '1'

        const washEntry = [...marked]
          .reverse()
          .map((k) => k.split(':'))
          .find(([, s]) => s === 'highlight' || s === 'both')
        const ruleEntry = [...marked]
          .reverse()
          .map((k) => k.split(':'))
          .find(([, s]) => s === 'underline' || s === 'both')
        const refTarget = [...run.kinds].find((k) => k.startsWith('ref:'))?.slice(4)
        const urlTarget = [...run.kinds].find((k) => k.startsWith('url:'))?.slice(4)
        const bookTarget = [...run.kinds].find((k) => k.startsWith('go:'))?.split(':')
        const washColour = washEntry?.[2] as ReaderMark['colour'] | undefined
        const ruleColour = ruleEntry?.[2] as ReaderMark['colour'] | undefined

        const classes = [
          run.kinds.has('em') ? 'italic' : '',
          run.kinds.has('strong') ? 'font-semibold' : '',
          run.kinds.has('code') ? 'font-mono text-[0.88em]' : '',
          // Raised and lowered without opening the line: a footnote number
          // or a formula's index must not push the lines apart around it.
          run.kinds.has('sup') ? 'align-super text-[0.72em] leading-[0]' : '',
          run.kinds.has('sub') ? 'align-sub text-[0.72em] leading-[0]' : '',
          run.kinds.has('smallcaps') ? '[font-variant-caps:small-caps]' : '',
          run.kinds.has('small') ? 'text-[0.85em]' : '',
          run.kinds.has('strike') ? 'line-through' : '',
          run.kinds.has('underline') ? 'underline decoration-1 underline-offset-[3px]' : '',
          // Full ink against a dimmed halo - lightness, not hue.
          //
          // It survives greyscale by construction, because lightness IS
          // the signal rather than a colour that happens to differ. No
          // weight or size change: those reflow the line, and the plane
          // being read is the one thing that must never move under the
          // reader.
          //
          // The wash and the underline this replaces were yellow, which
          // is the colour a reader reaches for first when marking a book.
          // Hue in the text plane belongs to them; the app speaks in
          // lightness and neutrals.
          // Full ink, and a little heavier.
          //
          // A STROKE, not font-weight. Bold changes glyph advance widths,
          // so the paragraph re-wraps and every line below it jumps - once
          // per sentence, for hours. That is the reflow that ruled out a
          // raised bubble, and it rules out bold for the same reason.
          // Stroking thickens the letterforms in place and changes no
          // metric at all. It is weight, not depth, so the flat-material
          // rule is untouched.
          active ? 'text-ink [-webkit-text-stroke:0.3px_currentColor]' : '',
          // The narration GLIDES from one sentence to the next: the line
          // being left dims as the next one comes up to full ink. Colour
          // only - the plane itself never moves.
          'transition-colors duration-500 ease-[var(--ease-out)]',
          washColour
            ? `mark-wash ${MARK_WASH[washColour]} [box-decoration-break:clone] [-webkit-box-decoration-break:clone]`
            : '',
          ruleColour
            ? // A rule drawn as a background, not text-decoration, so a new
              // one can be RULED - left to right, carrying on across the
              // line break the way a pen would. See .mark-rule.
              `mark-rule ${MARK_LINE[ruleColour]} ${MARK_RULE[ruleColour]}`
            : '',
          // A figure the text names. Underlined in the rule colour, not the
          // accent: it is a way to the picture, and the page has one accent
          // already - the line being read.
          refTarget || urlTarget || bookTarget
            ? 'cursor-pointer underline decoration-rule-strong decoration-1 underline-offset-[3px] hover:decoration-ink'
            : '',
        ]
          .filter(Boolean)
          .join(' ')

        const props = {
          // The hook the highlight tests and the follow-scroll both hold
          // onto, kept on the narrated run - which is the thing that should
          // be brought into view.
          'data-testid': active ? 'sentence' : undefined,
          'data-active': active ? 'true' : undefined,
          'data-mark': markId,
          'data-fresh': fresh ? '' : undefined,
          className: classes || undefined,
        }
        // A formula: drawn from its MathML where it starts, its words kept
        // in the page but out of sight, so every offset into the text (the
        // reader's marks, the narrated sentence) still lands where it did.
        const mathKind = [...run.kinds].find((k): k is `math:${number}` => k.startsWith('math:'))
        if (mathKind) {
          const formula = maths[Number(mathKind.slice(5))]
          const words = (
            <span key={i} {...props} className={`${classes} sr-only`}>
              {run.text}
            </span>
          )
          return piece.offsetInBlock + before === formula.start
            ? [<MathView key={`math-${i}`} mathml={formula.mathml} />, words]
            : [words]
        }
        const element = bookTarget && !refTarget ? (
          <a
            key={i}
            {...props}
            href={`#chapter-${bookTarget[1]}`}
            data-book-link=""
            data-chapter={bookTarget[1]}
            data-at={bookTarget[2]}
            onClick={followBookLink}
          >
            {run.text}
          </a>
        ) : urlTarget ? (
          <a
            key={i}
            {...props}
            href={urlTarget}
            target="_blank"
            rel="noopener noreferrer nofollow"
            data-external-link=""
            onClick={stopSeek}
          >
            {run.text}
          </a>
        ) : refTarget ? (
          <a key={i} {...props} href={`#${refTarget}`} data-figure-ref="" onClick={followFigureRef}>
            {run.text}
          </a>
        ) : (
          <span key={i} {...props}>
            {run.text}
          </span>
        )
        // A line break the book set (verse, an address): drawn after the
        // space it left in the text, so every offset into the text stays put.
        const broken = run.kinds.has('br') ? [element, <br key={`br-${i}`} />] : [element]
        // The book's own notes, at the point they follow; one at the very
        // start of the block goes before its first run.
        const notesHere = bookNotes.filter((n) => {
          const local = n.at - piece.offsetInBlock
          return (local > before && local <= consumed) || (i === 0 && n.at === 0 && piece.offsetInBlock === 0)
        })
        const noted = notesHere.map((n) => <BookNote key={`fn-${n.at}-${n.label}`} label={n.label} note={n.text} />)
        const withNotes = i === 0 && notesHere.some((n) => n.at === 0) ? [...noted, ...broken] : [...broken, ...noted]
        if (anchors.length === 0) return withNotes
        return [
          ...withNotes,
          ...anchors.map((m) => (
            <NoteAnchor key={`note-${m.id}`} markId={m.id} note={m.note!} onOpen={onOpenNote!} />
          )),
        ]
      })}
    </>
  )
}

/**
 * A passage, marked in the left margin.
 *
 * The circle control this replaces sat at the far right of the measure
 * with nothing tying it to the sentence it belonged to, and a native
 * `title` tooltip that covered the next line of text. A bar beside the
 * passage says which passage without saying anything.
 *
 * The bar's HEIGHT is CSS: `top: 0; bottom: 0` against the passage's own
 * inline box spans exactly the lines it occupies. Its `left` is measured
 * once by useChunkBars, because the containing block of an inline box
 * begins where its first fragment begins, not where the paragraph does.
 *
 * The hit area is wider than the mark. A 2px target is not a target, so
 * the button is 12px of transparent margin with the bar drawn down its
 * leading edge.
 */
function ChunkBar({ onPlay }: { onPlay: () => void }) {
  const t = useTranslations('reader')
  return (
    <button
      type="button"
      data-chunk-bar
      data-chrome
      // The passage under it carries the same jump; without this one
      // click would fire it twice.
      onClick={(e) => {
        e.stopPropagation()
        onPlay()
      }}
      aria-label={t('listenFromHere')}
      // Deliberately no `title`. The native tooltip appeared over the
      // following line and took a second to leave.
      className="absolute bottom-0 top-0 hidden w-3 items-stretch focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] sm:flex"
    >
      <span
        aria-hidden
        className="w-[2px] rounded-full bg-rule-strong opacity-40 transition-[opacity,background-color] group-hover/chunk:opacity-100 group-focus-visible/chunk:opacity-100"
      />
    </button>
  )
}

/**
 * Everything the text needs in order to be clickable.
 *
 * Grouped rather than threaded as separate props, because they are only
 * ever meaningful together: there is no such thing as a jump target for a
 * passage that cannot play.
 */
/** Where in the viewport a passage was clicked. */
export type ClickPoint = { x: number; y: number }

type JumpTarget = {
  /**
   * `charOffset` is where the clicked part begins INSIDE its chunk, so a
   * passage spanning three paragraphs can start at the one that was
   * asked for rather than at its own top. The pane does not know what
   * that is in milliseconds - it has no durations - so it passes the
   * character and lets the player apportion it.
   */
  /**
   * `target` is what was clicked, so a click on a mark can stand down;
   * `at` is where, for a click on the text itself (see onJumpToChunk).
   */
  onJump: (chunkIndex: number, charOffset: number, target?: EventTarget | null, at?: ClickPoint) => void
  canJump: (chunkIndex: number) => boolean
  /** A click on a passage that has no audio - the same guards as onJump. */
  onUnvoiced?: (chunkIndex: number, target?: EventTarget | null) => void
}

/**
 * Whether this block sits in the dimmed halo around the narration.
 *
 * Prose only. A heading carries its own colour and dimming one would
 * change its hue rather than its weight, which reads as a fault.
 */
function inHalo(
  pieces: { chunkIndex: number }[],
  activeChunkIndex: number | undefined,
): boolean {
  if (activeChunkIndex === undefined) return false
  return pieces.some((p) => Math.abs(p.chunkIndex - activeChunkIndex) <= FOLLOW_RADIUS)
}

/** Every piece of a block, each still carrying which chunk it came from. */
function BlockPieces({
  pieces,
  blockMarks,
  maths,
  bookNotes,
  links,
  blockStart,
  activeChunkIndex,
  activeSentence,
  sentenceOffsetsByChunk,
  firstOffsetByChunk,
  jump,
  marksByChunk,
  refs,
  onOpenNote,
}: {
  pieces: Piece[]
  blockMarks: { start: number; end: number; kind: MarkKind }[]
  maths?: MathRange[]
  bookNotes?: NoteRange[]
  links?: LinkRange[]
  /** The block's offset into its chapter; a link into the book lands by it. */
  blockStart: number
  refs?: FigureRef[]
  activeChunkIndex?: number
  activeSentence?: number
  sentenceOffsetsByChunk: Map<string, SentenceOffset[] | undefined>
  /**
   * The lowest offset each chunk still has a piece for, which is how a
   * piece knows it is its chunk's first. Computed from the laid-out
   * chapter BEFORE anything renders: this used to be a Set mutated while
   * rendering, and StrictMode's second render pass then saw every chunk
   * already marked, so no piece was ever first - no ids, no controls.
   */
  firstOffsetByChunk: Map<string, number>
  jump: JumpTarget
  marksByChunk: Map<string, ReaderMark[]>
  onOpenNote?: (markId: string) => void
}) {
  return (
    <>
      {pieces.map((piece, i) => {
        const isActiveChunk = activeChunkIndex === piece.chunkIndex
        // The id goes on a chunk's FIRST piece only. A chunk spanning a run
        // of list items would otherwise emit the same id several times, and
        // the transport's "scroll to what is being read" resolves it by id.
        const first = firstOffsetByChunk.get(piece.chunkId) === piece.offsetInChunk
        const offered = jump.canJump(piece.chunkIndex)
        return (
          <span
            key={`${piece.chunkId}-${i}`}
            id={first ? `chunk-${piece.chunkIndex}` : undefined}
            data-chunk-index={piece.chunkIndex}
            // The coordinates a highlight is stored in. A chunk broken
            // across three paragraphs is three pieces starting at three
            // different offsets, so the offset has to be on the element
            // rather than counted from the first one found.
            data-chunk-id={piece.chunkId}
            data-chunk-offset={piece.offsetInChunk}
            data-at={blockStart + piece.offsetInBlock}
            data-active={isActiveChunk ? 'true' : undefined}
            // No `title`. The native tooltip opened over the NEXT line of
            // text and sat there; the bar in the margin is the label.
            {...(offered
              ? {
                  // The word that was clicked, not the paragraph's first:
                  // with stored word timings the seek lands on it exactly.
                  onClick: (e: MouseEvent) =>
                    jump.onJump(
                      piece.chunkIndex,
                      piece.offsetInChunk + (characterUnderPointer(e.currentTarget, e.clientX, e.clientY) ?? 0),
                      e.target,
                      { x: e.clientX, y: e.clientY },
                    ),
                }
              : jump.onUnvoiced
                ? { onClick: (e: MouseEvent) => jump.onUnvoiced?.(piece.chunkIndex, e.target) }
                : {})}
            className={`scroll-mt-28 ${offered ? 'group/chunk relative cursor-pointer' : ''}`}
          >
            {/* On every piece, not just the first: a passage running across
                three paragraphs is marked beside all three, because that
                is where it is. */}
            {offered ? (
              <ChunkBar onPlay={() => jump.onJump(piece.chunkIndex, piece.offsetInChunk)} />
            ) : null}
            <PieceText
              piece={piece}
              blockMarks={blockMarks}
              maths={maths}
              bookNotes={bookNotes}
              links={links}
              activeSentence={activeSentence}
              isActiveChunk={isActiveChunk}
              sentenceOffsets={sentenceOffsetsByChunk.get(piece.chunkId)}
              readerMarks={marksByChunk.get(piece.chunkId)}
              refs={refs}
              onOpenNote={onOpenNote}
            />
          </span>
        )
      })}
    </>
  )
}

/**
 * A picture from the book, where the book put it.
 *
 * Unstyled beyond fitting the measure: these are the author's illustrations,
 * and cropping or framing them would be this app editorialising over someone
 * else's book. `alt` is empty on purpose - an EPUB's alt text is usually
 * absent or a filename, and inventing a description would be worse than
 * admitting there is a picture here whose content we cannot name.
 */
/**
 * A caption, when the book gave one, is set directly under its picture -
 * see pairCaptions for why it so often was not there to begin with. It
 * keeps its passage: it is still narrated, still clickable to listen from,
 * still markable, only in the place a reader looks for it.
 */
function measureNatural(img: HTMLImageElement) {
  if (img.naturalWidth > 0) img.style.setProperty('--natural-width', `${img.naturalWidth}px`)
}

function Figure({ imageId, id, caption }: { imageId: string; id?: string; caption?: ReactNode }) {
  return (
    <figure id={id} className="figure-flash my-8 flex scroll-mt-28 flex-col items-center">
      {/* Scaled by the same factor as the reading type, so a chart keeps its
          size beside the text on a wide screen instead of shrinking to a
          stamp in the middle of 24px prose - and never past the column. The
          natural width is only known once the picture has loaded; until
          then it shows at its own size, as before. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/images/${imageId}`}
        alt=""
        loading="lazy"
        decoding="async"
        // A cached picture can finish before hydration attaches onLoad, so the
        // ref reads it too.
        ref={(img) => {
          if (img?.complete) measureNatural(img)
        }}
        onLoad={(e) => measureNatural(e.currentTarget)}
        className="block h-auto w-[min(100%,calc(var(--natural-width,auto)*var(--reading-scale,1)))] max-w-full rounded-control"
      />
      {caption ? (
        <figcaption className="mt-3 max-w-[60ch] break-words text-center font-text text-sm leading-snug text-ink-soft">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  )
}

/**
 * Body text, and the floor every heading has to clear.
 *
 * A heading was rendering SMALLER and fainter than the prose under it -
 * 1.0625rem against this, in ink-soft - which made a subheading read as an
 * aside. Whatever else changes here, a heading is never smaller than the
 * text it introduces; readerHeadingSizes exists so a test can hold that.
 */
/**
 * How far either side of the narrated passage the page dims.
 *
 * The eye responds to LOCAL contrast, not global. The spoken line only
 * has to be brighter than what sits beside it, so dimming the whole page
 * buys nothing and costs the density that makes a page look like a page.
 * One chunk either side is a halo; raise it if that reads as damage
 * rather than focus.
 */
export const FOLLOW_RADIUS = 1

const NO_CHUNKS: ReaderChunk[] = []
const NO_LINKS: LinkRange[] = []

/** What linkFigureReferences made of a laid-out chapter, and the labels it was made against. */
const linkedCache = new WeakMap<object, { labelled: string; linked: LaidChapter }>()

function sameChunks(a: ReaderChunk[], b: ReaderChunk[]): boolean {
  return a === b || (a.length === b.length && a.every((c, i) => c === b[i]))
}
const NO_MARKS: ReaderMark[] = []

export const READER_BODY_REM = 1.1875

/**
 * Headings as multiples of the body, not fixed sizes.
 *
 * Fixed rems outranked the body only at the one body size there used to be.
 * At the reader's Large (1.375rem) a fixed 1.3125rem h3 would sit BELOW its
 * own prose. These are today's sizes divided by today's body, so Standard
 * renders exactly as it always has.
 */
export const READER_HEADING_RATIO = {
  h1: 2.75 / READER_BODY_REM,
  h2: 1.75 / READER_BODY_REM,
  h3: 1.3125 / READER_BODY_REM,
} as const

/**
 * The reading surface.
 *
 * Deliberately does NOT print the chapter's title. The book already contains
 * its own headings, and printing the contents-list title above them produced
 * the same words twice - once as our heading, once as the book's own, which
 * used to arrive flattened into ordinary prose. The contents list in the
 * margin is where a title belongs; the text shows what the book says.
 */
export function ReaderPane({
  chapters,
  chunks,
  activeChunkIndex,
  activeSentence,
  blocksByChapter,
  onJumpToChunk,
  playableChunkIndexes,
  onUnvoiced,
  marks = [],
  onOpenNote,
  imageIds,
  bookCss,
  zoomImages = true,
  flat = false,
}: {
  /**
   * Never paged, and never the one that decides the view: a pane shown in a
   * sheet. Without it, the pane started its own view watcher, and closing
   * the sheet unmounted that and turned Pages off under the book.
   */
  flat?: boolean
  /** Pictures take the zoom controls. A comic's pages do not: they are the page, already full width. */
  zoomImages?: boolean
  /** Picture key to served image id, for chapters shown in their own markup. */
  imageIds?: Map<string, string>
  /** The book's own stylesheet, cleaned and scoped (null for a book read from blocks). */
  bookCss?: string | null
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  activeChunkIndex?: number
  activeSentence?: number
  /** The book's own structure, keyed by chapter id. */
  blocksByChapter?: Map<string, ReaderBlock[]>
  /**
   * Listen from this passage. Absent, the text is not clickable at all.
   * `at` is where a click on the words landed - the caller offers playing
   * from there rather than starting at once. The margin bar, which says
   * what it does, leaves it out.
   */
  onJumpToChunk?: (chunkIndex: number, charOffset: number, at?: ClickPoint) => void
  /** Chunks that have audio. Only these are offered; the rest cannot play. */
  playableChunkIndexes?: Set<number>
  /**
   * A passage without audio was clicked. It used to do nothing at all,
   * which reads as a broken click once the reader knows passages play.
   */
  onUnvoiced?: (chunkIndex: number) => void
  /** What the reader has marked in this book. */
  marks?: ReaderMark[]
  /** Open a note in full. Absent, noted marks carry no glyph. */
  onOpenNote?: (markId: string) => void
}) {
  const t = useTranslations('reader')
  const article = useRef<HTMLElement | null>(null)
  // The bars are placed against the text, so they are re-placed whenever
  // the text or what can play changes.
  useChunkBars(article, `${chunks.length}:${playableChunkIndexes?.size ?? 0}`)

  // Per chunk, and SHARED with the last render wherever a chunk's marks did
  // not change: a paragraph re-renders when its own marks change, not
  // whenever anyone marks anything anywhere in the book.
  const lastMarks = useRef(new Map<string, ReaderMark[]>())
  const marksByChunk = useMemo(() => {
    const byChunk = new Map<string, ReaderMark[]>()
    for (const m of marks) {
      const list = byChunk.get(m.chunkId)
      if (list) list.push(m)
      else byChunk.set(m.chunkId, [m])
    }
    // Oldest first, so a mark laid over an older one wins the wash -
    // which is what stacking highlighters does on paper.
    for (const [chunkId, list] of byChunk) {
      list.sort((a, b) => a.start - b.start)
      const before = lastMarks.current.get(chunkId)
      if (before && before.length === list.length && before.every((m, i) => m === list[i])) {
        byChunk.set(chunkId, before)
      }
    }
    lastMarks.current = byChunk
    return byChunk
  }, [marks])

  // Per chapter, for the chapters shown in their own markup.
  const chunksByChapter = useMemo(() => {
    const by = new Map<string, ReaderChunk[]>()
    for (const c of chunks) {
      const list = by.get(c.chapterId)
      if (list) list.push(c)
      else by.set(c.chapterId, [c])
    }
    return by
  }, [chunks])
  // What was laid out last time, per chapter: the same chapter, blocks and
  // passages lay out the same, and most of a book is unchanged whenever one
  // more chapter arrives.
  const laidCache = useRef(
    new Map<string, { chapter: ReaderChapter; blocks: ReaderBlock[] | undefined; own: ReaderChunk[]; laid: LaidChapter }>(),
  )

  /**
   * The whole book laid out ONCE.
   *
   * This used to run inside render, for every chapter, on every render -
   * and the reader re-rendered on every timeupdate. Laying out a 1,105
   * passage book and reconciling its ~10,000 spans four times a second
   * froze the page for 100-160ms each time, which is what made following
   * the narration stutter. Nothing here depends on where the narration is.
   */
  const book = useMemo(() => {
    const cache = laidCache.current
    const laid = chapters.map((chapter) => {
      const own = chunksByChapter.get(chapter.id) ?? NO_CHUNKS
      const blocks = blocksByChapter?.get(chapter.id)
      const hit = cache.get(chapter.id)
      if (hit && hit.chapter === chapter && hit.blocks === blocks && sameChunks(hit.own, own)) return hit.laid
      const fresh = layOutChapter(chapter, own, blocks)
      cache.set(chapter.id, { chapter, blocks, own, laid: fresh })
      return fresh
    })
    // Book-wide, for "see Fig 3.2" written in chapter 4. A chapter's own
    // figure still wins over another's of the same number - books that
    // restart numbering per chapter reuse every label.
    const everywhere = new Map<string, string>()
    for (const chapter of laid)
      for (const [label, id] of chapter.labels) if (!everywhere.has(label)) everywhere.set(label, id)
    // Linked once per chapter and kept while the book's labels are the same,
    // so a chapter arriving does not redraw those already on the page.
    const labelled = JSON.stringify([...everywhere])
    return laid.map((chapter) => {
      const hit = linkedCache.get(chapter)
      if (hit && hit.labelled === labelled) return hit.linked
      const linked = linkFigureReferences(chapter, everywhere)
      linkedCache.set(chapter, { labelled, linked })
      return linked
    })
  }, [chapters, chunksByChapter, blocksByChapter])

  /**
   * Clicking a passage offers to listen from it (see onJumpToChunk).
   *
   * Only where there is audio: offering a jump that cannot play is worse
   * than not offering one, and the player would sit on a chunk with no
   * source while the previous one carried on. A click on a passage without
   * audio goes to onUnvoiced instead, which says so. See isPlainClick for
   * which clicks count.
   */
  const canJump = useCallback(
    (chunkIndex: number) => Boolean(onJumpToChunk) && (playableChunkIndexes?.has(chunkIndex) ?? false),
    [onJumpToChunk, playableChunkIndexes],
  )
  const onJump = useCallback(
    (chunkIndex: number, charOffset: number, target?: EventTarget | null, at?: ClickPoint) => {
      if (!isPlainClick(target)) return
      onJumpToChunk?.(chunkIndex, charOffset, at)
    },
    [onJumpToChunk],
  )
  const onUnvoicedClick = useCallback(
    (chunkIndex: number, target?: EventTarget | null) => {
      if (isPlainClick(target)) onUnvoiced?.(chunkIndex)
    },
    [onUnvoiced],
  )
  // Stable, so a memoised block only re-renders when something about IT
  // changes - not because the parent built a fresh object.
  const jump = useMemo<JumpTarget>(
    () => ({ canJump, onJump, onUnvoiced: onUnvoiced ? onUnvoicedClick : undefined }),
    [canJump, onJump, onUnvoiced, onUnvoicedClick],
  )

  const linksByChapter = useMemo(() => {
    const by = new Map<string, LinkRange[]>()
    for (const [id, blocks] of blocksByChapter ?? []) {
      by.set(
        id,
        blocks.flatMap((b) => (b.links ?? []).map((l) => ({ ...l, start: b.start + l.start, end: b.start + l.end }))),
      )
    }
    return by
  }, [blocksByChapter])
  const noImages = useMemo(() => new Map<string, string>(), [])
  // Scroll or Pages (this device's choice, at md and wider).
  useEffect(() => (flat ? undefined : watchReaderView()), [flat])
  const paged = useReaderView((s) => s.pages)
  const pages = paged && !flat
  // Cleaned again here rather than trusted as stored (cleaning a clean
  // sheet changes nothing), and put under the reader's own rules: the
  // book's layer sits below everything the reader sets (globals.css).
  const css = useMemo(() => (bookCss ? `@layer book {\n${cleanBookCss([bookCss])}\n}` : ''), [bookCss])

  // A comic has no text at all, only its pages in markup: it still reads.
  if (chunks.length === 0 && !chapters.some((c) => c.html || c.pendingChars !== undefined)) {
    return <p className="font-text text-sm text-ink-soft">{t('pane.empty')}</p>
  }

  return (
    <article
      ref={article}
      data-reading-article
      // Width from the Margins setting, in ch of the READING type: set on the
      // article itself, or ch resolves against the page's 16px and the column
      // stays ~580px wide however large the text is. Weight from Bold text,
      // inherited so a term or heading that sets its own weight still wins.
      className="relative mx-auto max-w-[var(--reading-measure,68ch)] text-[length:var(--reading-size,1.1875rem)] [font-family:var(--reading-face,var(--font-literata))] [font-weight:var(--reading-weight,400)]"
    >
      {css ? <style>{css}</style> : null}
      {zoomImages ? <ImageZoom root={article} /> : null}
      {pages ? <Pages article={article} /> : null}
      {book.map((laidChapter) => {
        // A chapter hears about the narration only when it is near enough
        // to be affected by it; every other chapter gets identical props and
        // is skipped by memo.
        const near =
          activeChunkIndex !== undefined &&
          activeChunkIndex >= laidChapter.first - FOLLOW_RADIUS &&
          activeChunkIndex <= laidChapter.last + FOLLOW_RADIUS
        const blocks = (
          <ChapterSection
            key={laidChapter.chapter.id}
            laid={laidChapter}
            activeChunkIndex={near ? activeChunkIndex : undefined}
            activeSentence={near ? activeSentence : undefined}
            jump={jump}
            marksByChunk={marksByChunk}
            onOpenNote={onOpenNote}
          />
        )
        const html = laidChapter.chapter.html
        if (!html) return blocks
        return (
          <HtmlChapter
            key={laidChapter.chapter.id}
            chapterId={laidChapter.chapter.id}
            chapterIndex={laidChapter.chapter.index}
            html={html}
            chunks={chunksByChapter.get(laidChapter.chapter.id) ?? NO_CHUNKS}
            links={linksByChapter.get(laidChapter.chapter.id) ?? NO_LINKS}
            imageIds={imageIds ?? noImages}
            activeChunkIndex={near ? activeChunkIndex : undefined}
            activeSentence={near ? activeSentence : undefined}
            marks={laidChapter.chunkIds.flatMap((id) => marksByChunk.get(id) ?? NO_MARKS)}
            jump={jump}
            fallback={blocks}
          />
        )
      })}
    </article>
  )
}

/**
 * How many characters into `piece` the pointer is, or null when the browser
 * cannot say (no caret API, or the point is not on this piece's text - the
 * margin bar, the gap between paragraphs). The caller falls back to the
 * start of the piece, which is where a click always used to go.
 */
function characterUnderPointer(piece: Element, x: number, y: number): number | null {
  let point: { node: Node; offset: number } | null = null
  if (typeof document.caretPositionFromPoint === 'function') {
    const p = document.caretPositionFromPoint(x, y)
    if (p) point = { node: p.offsetNode, offset: p.offset }
  } else if (typeof document.caretRangeFromPoint === 'function') {
    const r = document.caretRangeFromPoint(x, y)
    if (r) point = { node: r.startContainer, offset: r.startOffset }
  }
  return point ? chunkOffsetAt(piece, point.node, point.offset) : null
}

/**
 * A click on the text that means "this passage", not something else.
 *
 * A click that ends a text selection is not one: without this, finishing a
 * drag to copy a sentence would seek the book out from under the reader.
 * Nor is a click on a mark, which opens the mark (useMarks listens for it);
 * playing from it as well meant that removing a highlight jumped the
 * narration there and started it - listening from a mark is a button in
 * its popover instead.
 */
function isPlainClick(target?: EventTarget | null): boolean {
  const selection = typeof window === 'undefined' ? null : window.getSelection()
  if (selection && !selection.isCollapsed) return false
  return !(target instanceof Element && target.closest('[data-mark]'))
}

/** A laid-out block, with the figures its prose names. */
type UnitItem = LaidOutBlock & { refs?: FigureRef[] }

/** How a paragraph or quote sits on the line, as the book set it. */
// A book's own centred or right-set block keeps its alignment; only running
// text follows the reader's Justify setting (and hyphenates when it does,
// or justified lines open rivers of space).
const ALIGN: Record<'start' | 'center' | 'right', string> = {
  start: '[text-align:var(--reading-align,start)] [hyphens:var(--reading-hyphens,manual)]',
  center: 'text-center',
  right: 'text-right',
}

/** One unit of the page: a paragraph, a heading, a whole list, a rule. */
type Unit = {
  key: string
  kind: BlockKind | 'list'
  items: UnitItem[]
  /** For a figure: its caption, set under it, and the id the prose links to. */
  caption?: UnitItem
  anchor?: string
  /** Every chunk any of its pieces came from, for comparing marks. */
  chunkIds: string[]
  /** Lowest and highest chunk any of its pieces came from. */
  first: number
  last: number
}

type LaidChapter = {
  chapter: ReaderChapter
  units: Unit[]
  chunkIds: string[]
  /** A rough height before it is laid out - see ChapterSection. */
  estimatedPx: number
  sentenceOffsetsByChunk: Map<string, SentenceOffset[] | undefined>
  firstOffsetByChunk: Map<string, number>
  first: number
  last: number
  /** Figure label -> the element id of the picture it captions. */
  labels: Map<string, string>
  /** Not held yet: blank space of `estimatedPx` until its text arrives. */
  pending?: boolean
}

/**
 * Every "Fig 4.11" in the chapter's prose, linked to its picture - but only
 * where there IS a picture with that caption. A reference the book never
 * captioned stays plain text rather than a link that goes nowhere.
 *
 * And every web address written out in the prose, linked to itself. A
 * "fig 2" inside an address is part of the address, not a figure.
 */
function linkFigureReferences(chapter: LaidChapter, everywhere: Map<string, string>): LaidChapter {
  const link = (item: UnitItem): UnitItem => {
    if (item.block.kind === 'figure' || item.block.kind === 'hr') return item
    const refs: FigureRef[] = findUrls(blockText(item)).map((u) => ({
      start: u.start,
      end: u.end,
      target: u.href,
      external: true,
    }))
    const inUrl = (at: number) => refs.some((u) => at >= u.start && at < u.end)
    if (everywhere.size > 0) {
      for (const r of figureReferences(item)) {
        const target = chapter.labels.get(r.label) ?? everywhere.get(r.label)
        if (target && !inUrl(r.start)) refs.push({ start: r.start, end: r.end, target })
      }
    }
    return refs.length > 0 ? { ...item, refs } : item
  }
  return {
    ...chapter,
    // A caption naming its own figure is not a reference to it.
    units: chapter.units.map((unit) => (unit.kind === 'figure' ? unit : { ...unit, items: unit.items.map(link) })),
  }
}

function layOutChapter(
  chapter: ReaderChapter,
  chunks: ReaderChunk[],
  chapterBlocks?: ReaderBlock[],
): LaidChapter {
  if (chapter.pendingChars !== undefined) {
    // Paragraph breaks are not known, so they are guessed at one to a
    // few hundred characters.
    const estimatedPx = Math.round((chapter.pendingChars / 72) * 33 + (chapter.pendingChars / 500) * 18 + 56)
    return {
      chapter,
      units: [],
      chunkIds: [],
      estimatedPx,
      sentenceOffsetsByChunk: new Map(),
      firstOffsetByChunk: new Map(),
      first: Infinity,
      last: -Infinity,
      labels: new Map(),
      pending: true,
    }
  }
  const chapterChunks = chunks
    .filter((c) => c.chapterId === chapter.id)
    .map((c) => ({
      ...c,
      charStart: c.charStart ?? 0,
      charEnd: c.charEnd ?? (c.charStart ?? 0) + c.rawText.length,
    }))
  const blocks = chapterBlocks ?? []
  // Anything ingested before the book's structure was kept has no
  // blocks, and rendering only what blocks cover would show those
  // books a blank page. Their chunks come back as paragraphs of
  // their own and go through the SAME renderer as everything else,
  // so the halo, the marks and the bar you click to listen from a
  // passage are theirs without being built twice. They go last
  // because a book with no structure usually has no character
  // offsets either, so there is no position to interleave them at.
  const laid = [...layoutChapter(blocks, chapterChunks), ...orphanBlocks(blocks, chapterChunks)]

  const sentenceOffsetsByChunk = new Map(chapterChunks.map((c) => [c.id, c.sentenceOffsets]))
  // The first surviving piece of each chunk. Not simply offset 0: a
  // block that lays out to nothing is skipped, and its chunk's
  // opening piece goes with it.
  const firstOffsetByChunk = new Map<string, number>()
  for (const item of laid) {
    for (const piece of item.pieces) {
      const lowest = firstOffsetByChunk.get(piece.chunkId)
      if (lowest === undefined || piece.offsetInChunk < lowest) {
        firstOffsetByChunk.set(piece.chunkId, piece.offsetInChunk)
      }
    }
  }

  const span = (items: LaidOutBlock[]) => {
    let first = Infinity
    let last = -Infinity
    const ids = new Set<string>()
    for (const item of items)
      for (const p of item.pieces) {
        if (p.chunkIndex < first) first = p.chunkIndex
        if (p.chunkIndex > last) last = p.chunkIndex
        ids.add(p.chunkId)
      }
    return { first, last, chunkIds: [...ids] }
  }

  const pairing = pairCaptions(laid)
  const labels = new Map<string, string>()

  const units: Unit[] = []
  for (let i = 0; i < laid.length; i += 1) {
    const item = laid[i]
    const { block } = item
    const key = `${block.kind}-${block.start}-${i}`

    // Set under its picture instead, wherever it stood in the text.
    if (pairing.captions.has(item)) continue

    if (block.kind === 'figure') {
      const caption = pairing.captionOf.get(item)
      const label = pairing.labelOf.get(item)
      const anchor = label ? `figure-${chapter.index}-${i}` : undefined
      if (label && anchor && !labels.has(label)) labels.set(label, anchor)
      units.push(
        caption
          ? { key, kind: 'figure', items: [item], caption, anchor, ...span([caption]) }
          : { key, kind: 'figure', items: [item], first: Infinity, last: -Infinity, chunkIds: [] },
      )
      continue
    }
    if (block.kind === 'hr') {
      units.push({ key, kind: block.kind, items: [item], first: Infinity, last: -Infinity, chunkIds: [] })
      continue
    }
    if (item.pieces.length === 0) continue

    if (block.kind === 'li') {
      // Consecutive items are gathered into one list, so a bulleted
      // list is a list rather than a column of unrelated paragraphs.
      const group: LaidOutBlock[] = []
      let j = i
      while (j < laid.length && laid[j].block.kind === 'li') {
        if (laid[j].pieces.length > 0) group.push(laid[j])
        j += 1
      }
      i = j - 1
      units.push({ key, kind: 'list', items: group, ...span(group) })
      continue
    }
    units.push({ key, kind: block.kind, items: [item], ...span([item]) })
  }

  const whole = span(laid)
  // Characters over a line of the measure, times a line of body text, plus
  // each block's own margin. Only has to be near: the browser swaps in the
  // real height the first time the chapter is drawn and remembers it.
  const chars = laid.reduce((n, item) => n + item.pieces.reduce((m, p) => m + p.text.length, 0), 0)
  const estimatedPx = Math.round((chars / 72) * 33 + units.length * 18 + 56)
  return {
    chapter,
    units,
    chunkIds: whole.chunkIds,
    estimatedPx,
    sentenceOffsetsByChunk,
    firstOffsetByChunk,
    first: whole.first,
    last: whole.last,
    labels,
  }
}

/**
 * Props equal, except that the marks map is compared only for the chunks
 * this part of the page actually shows - the map itself is new whenever
 * any mark anywhere changes.
 */
function sameExceptMarks(chunkIds: (p: object) => string[]) {
  return (prev: Record<string, unknown>, next: Record<string, unknown>) => {
    for (const k of Object.keys(next)) {
      if (k === 'marksByChunk') continue
      if (prev[k] !== next[k]) return false
    }
    const a = prev.marksByChunk as Map<string, ReaderMark[]>
    const b = next.marksByChunk as Map<string, ReaderMark[]>
    return a === b || chunkIds(next).every((id) => a.get(id) === b.get(id))
  }
}

const ChapterSection = memo(function ChapterSection({
  laid,
  activeChunkIndex,
  activeSentence,
  jump,
  marksByChunk,
  onOpenNote,
}: {
  laid: LaidChapter
  activeChunkIndex?: number
  activeSentence?: number
  jump: JumpTarget
  marksByChunk: Map<string, ReaderMark[]>
  onOpenNote?: (markId: string) => void
}) {
  return (
    <section
      id={`chapter-${laid.chapter.index}`}
      data-chapter-id={laid.chapter.id}
      data-pending={laid.pending ? '' : undefined}
      className="scroll-mt-24 pt-14 first:pt-0"
      // Lazy drawing. A chapter off screen is not laid out or painted
      // until the reader comes near it - a whole book is ~10,000 spans, and
      // the browser was laying out and painting every one of them on load
      // and again on every resize or change of type size. The DOM stays,
      // so find-in-page, selection, the notes index and the narration can
      // all still reach any passage.
      //
      // Height only. `contain-intrinsic-size` with one value sizes BOTH
      // axes, so every skipped chapter claimed thousands of pixels of width
      // too - harmless in the desktop grid's fixed column, but on a phone it
      // widened the whole reading column to 68ch and cut the text off at
      // the right edge of the screen.
      //
      // A chapter not held yet has nothing to skip: it is just its height.
      style={
        laid.pending
          ? { minHeight: laid.estimatedPx }
          : {
              contentVisibility: 'auto',
              containIntrinsicBlockSize: `auto ${laid.estimatedPx}px`,
            }
      }
    >
      {laid.units.map((unit) => {
        const near =
          activeChunkIndex !== undefined &&
          activeChunkIndex >= unit.first - FOLLOW_RADIUS &&
          activeChunkIndex <= unit.last + FOLLOW_RADIUS
        const holds =
          activeChunkIndex !== undefined &&
          activeChunkIndex >= unit.first &&
          activeChunkIndex <= unit.last
        return (
          <UnitBlock
            key={unit.key}
            unit={unit}
            activeChunkIndex={near ? activeChunkIndex : undefined}
            activeSentence={holds ? activeSentence : undefined}
            sentenceOffsetsByChunk={laid.sentenceOffsetsByChunk}
            firstOffsetByChunk={laid.firstOffsetByChunk}
            jump={jump}
            marksByChunk={marksByChunk}
            onOpenNote={onOpenNote}
          />
        )
      })}
    </section>
  )
}, sameExceptMarks((p) => (p as { laid: LaidChapter }).laid.chunkIds))

const UnitBlock = memo(function UnitBlock({
  unit,
  activeChunkIndex,
  activeSentence,
  sentenceOffsetsByChunk,
  firstOffsetByChunk,
  jump,
  marksByChunk,
  onOpenNote,
}: {
  unit: Unit
  activeChunkIndex?: number
  activeSentence?: number
  sentenceOffsetsByChunk: Map<string, SentenceOffset[] | undefined>
  firstOffsetByChunk: Map<string, number>
  jump: JumpTarget
  marksByChunk: Map<string, ReaderMark[]>
  onOpenNote?: (markId: string) => void
}) {
  const halo = useHalo()
  const pieces = (laidOut: UnitItem) => (
    <BlockPieces
      pieces={laidOut.pieces}
      blockMarks={laidOut.block.marks}
      maths={laidOut.block.maths}
      bookNotes={laidOut.block.notes}
      links={laidOut.block.links}
      blockStart={laidOut.block.start}
      refs={laidOut.refs}
      activeChunkIndex={activeChunkIndex}
      activeSentence={activeSentence}
      sentenceOffsetsByChunk={sentenceOffsetsByChunk}
      jump={jump}
      marksByChunk={marksByChunk}
      onOpenNote={onOpenNote}
      firstOffsetByChunk={firstOffsetByChunk}
    />
  )
  const item = unit.items[0]

  const body = (() => {
  switch (unit.kind) {
    case 'hr':
      return <hr className="mx-auto my-10 w-16 border-0 border-t border-rule-strong" />
    case 'figure':
      return item.block.imageId ? (
        <Figure
          imageId={item.block.imageId}
          id={unit.anchor}
          caption={unit.caption ? pieces(unit.caption) : undefined}
        />
      ) : null
    case 'list': {
      const ordered = item?.block.ordered
      const List = ordered ? 'ol' : 'ul'
      return (
        <List
          // The numbers hang in the gutter, so the gutter is as wide as the
          // widest of them: a fixed one cut "10." to "0." and a list of a
          // hundred to its last digit. ch is the width of a digit.
          style={ordered ? { paddingLeft: `calc(${String(unit.items.length).length}ch + 1.1em)` } : undefined}
          className={`my-4 space-y-1.5 break-words pl-6 [text-align:var(--reading-align,start)] [hyphens:var(--reading-hyphens,manual)] text-[length:var(--reading-size,1.1875rem)] leading-[var(--reading-leading,1.75)] [font-family:var(--reading-face,var(--font-literata))] text-ink marker:text-ink-faint ${
            ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {unit.items.map((g, gi) => (
            <li key={`${g.block.start}-${gi}`} className="relative pl-1">
              {pieces(g)}
            </li>
          ))}
        </List>
      )
    }
    case 'h1':
      // A part opener, set the way a book sets one: the reading face at
      // display size, ink rather than an accent, a long run of space above
      // and a hairline under it. In a scroll view it cannot have a page to
      // itself, so it takes the distance a page break would have.
      return (
        <h2
          className="relative mb-8 mt-16 break-words border-b border-rule pb-5 font-semibold sm:mb-10 sm:mt-28 sm:pb-6 leading-[1.08] tracking-[-0.02em] text-ink [font-family:var(--reading-face,var(--font-literata))] [text-wrap:balance] first:mt-4"
          style={{
            fontSize: `calc(var(--reading-size, ${READER_BODY_REM}rem) * ${READER_HEADING_RATIO.h1})`,
          }}
        >
          {pieces(item)}
        </h2>
      )
    case 'h2':
      return (
        <h3
          className="relative mb-5 mt-12 flex items-baseline gap-3 sm:mb-6 sm:mt-16 break-words font-semibold leading-[1.15] tracking-[-0.015em] text-ink [font-family:var(--reading-face,var(--font-literata))] [text-wrap:balance] first:mt-2"
          style={{
            fontSize: `calc(var(--reading-size, ${READER_BODY_REM}rem) * ${READER_HEADING_RATIO.h2})`,
          }}
        >
          {/* The mark a chapter opening gets in a printed book, and in
              the reference: small, solid, and in the same accent as
              the words beside it. */}
          <span aria-hidden className="mt-[0.38em] h-[0.32em] w-[0.32em] shrink-0 bg-reading" />
          <span className="min-w-0">{pieces(item)}</span>
        </h3>
      )
    case 'h3':
      return (
        <h4
          className="relative mb-3 mt-10 break-words font-semibold leading-snug tracking-[-0.01em] text-ink [font-family:var(--reading-face,var(--font-literata))] first:mt-0"
          style={{
            fontSize: `calc(var(--reading-size, ${READER_BODY_REM}rem) * ${READER_HEADING_RATIO.h3})`,
          }}
        >
          {pieces(item)}
        </h4>
      )
    case 'code':
      return (
        <CodeBlock
          code={item.block.code ?? item.pieces.map((p) => p.text).join('')}
          lang={item.block.lang}
        />
      )
    case 'table':
      return item.block.table ? <TableBlock table={item.block.table} /> : null
    case 'blockquote':
      return (
        <blockquote
          data-end-mark={item.block.endMark}
          className={`${item.block.endMark ? END_MARK : ''} relative my-5 break-words border-l-2 border-rule-strong pl-4 text-[1.125rem] leading-[1.7] text-ink-soft ${ALIGN[item.block.align ?? 'start']}`}
        >
          {pieces(item)}
        </blockquote>
      )
    default:
      return (
        <p
          // Dimmed while the narration is nearby, so the spoken line is
          // the only full-ink text in its neighbourhood. Both values are
          // legal body colours, so the halo stays readable - you can
          // still glance ahead, which is the whole point of reading
          // along rather than watching a teleprompter.
          data-end-mark={item.block.endMark}
          className={`${item.block.endMark ? END_MARK : ''} relative whitespace-pre-line break-words py-1 ${ALIGN[item.block.align ?? 'start']} ${item.block.indent ? 'pl-6' : ''} ${item.block.term ? 'font-semibold' : ''} text-[length:var(--reading-size,1.1875rem)] leading-[var(--reading-leading,1.75)] [font-family:var(--reading-face,var(--font-literata))] transition-colors duration-500 ease-[var(--ease-out)] ${
            halo && inHalo(item.pieces, activeChunkIndex) ? 'text-ink-dim' : 'text-ink'
          }`}
        >
          {pieces(item)}
        </p>
      )
  }
  })()
  // A sidebar, note or tip: on a panel with a rule, apart from the running
  // text. Each unit draws its own piece of the panel, flush with the next,
  // so a run of them reads as one box.
  return item?.block.boxed ? (
    <div data-boxed="" className="flow-root border-l-2 border-rule-strong bg-ground-sunk px-4 [&>*:first-child]:mt-3 [&>*:last-child]:mb-3">
      {body}
    </div>
  ) : (
    body
  )
}, sameExceptMarks((p) => (p as { unit: Unit }).unit.chunkIds))
