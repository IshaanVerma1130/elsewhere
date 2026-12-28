'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePageCarried, usePagePlayer, useViewedBook } from '@/components/player/ViewedBook'
import { useLazyChapters } from '@/hooks/useLazyChapters'
import { chapterAt } from '@/lib/reader/chapter-position'
import { useMarksStore } from '@/stores/marksStore'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { useListenFrom } from '@/hooks/useListenFrom'
import { useChunkTimings } from '@/hooks/useChunkTimings'
import { useWordHighlight } from '@/hooks/useWordHighlight'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'
import { activeSentenceIndex } from '@/lib/player/highlight'
import type { ManifestEntry } from '@/lib/player/manifest'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { narratedElement, useFollowScroll } from '@/hooks/useFollowScroll'
import { gliding, readingArea } from '@/lib/reader/glide'
import { readingPlaceTarget } from '@/lib/reader/reading-place'
import { usePresence } from '@/hooks/usePresence'
import { useNarrationInView } from '@/hooks/useNarrationInView'
import { useViewedChapter } from '@/hooks/useViewedChapter'
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'
import { NarrationRail } from './NarrationRail'
import { useRailPlacement, useModalOpen } from '@/hooks/useRailPlacement'
import { MarkPopover } from './MarkPopover'
import { PlayFromHere } from './PlayFromHere'
import { NoteMarkers } from './NoteMarkers'
import { HaloProvider } from './halo-context'
import { Sheet } from '@/components/chrome/Sheet'
import { useMarks } from '@/hooks/useMarks'
import { Ribbon } from '@/components/binding/Ribbon'
import {
  ReaderPane,
  type ReaderChapter,
  type ReaderChunk,
  type ReaderBlock,
  type ReaderMark,
  type ClickPoint,
} from './ReaderPane'

/**
 * The default must be ONE array, not a fresh literal per render. useMarks
 * mirrors this prop into state on identity change, so a `marks={[]}` that is
 * new every render is an infinite render loop - it OOM'd the test worker at
 * 4GB before any assertion ran.
 */
const NO_MARKS: ReaderMark[] = []
const NO_ENTRIES: ManifestEntry[] = []

/** Long enough to read five words, short enough not to linger over the text. */
const UNVOICED_NOTE_MS = 2400
/** The width a note's preview may take beside a column in Pages, as a margin's `room`. */
const PAGES_NOTE_ROOM = 240

/**
 * Drives ReaderPane's highlight from the player store rather than calling
 * useAudiobookPlayer a second time. That hook owns two real <audio>
 * elements and their play/pause/seek side effects - instantiating it again
 * here would create a second, competing pair of audio elements. The store's
 * `offsetMs` is already kept exactly in step with the hook's `elapsedMs` on
 * every timeupdate (see useAudiobookPlayer), so reading it from the store is
 * equivalent and side-effect free.
 */
export function ReaderWithHighlight({
  chapters: shippedChapters,
  chunks: shippedChunks,
  entries = NO_ENTRIES,
  blocksByChapter: shippedBlocks,
  marks: initialMarks = NO_MARKS,
  imageIds,
  bookCss,
  zoomImages,
  hideRail = false,
}: {
  /** No narration rail in the margin (the public sample, where the page frames the reader itself). */
  hideRail?: boolean
  /** See ReaderPane: off for a comic. */
  zoomImages?: boolean
  /** Picture key to served image id, for chapters shown in their own markup. */
  imageIds?: Map<string, string>
  /** The book's own stylesheet (lib/book/css-clean.ts); null for a book read from blocks. */
  bookCss?: string | null
  /** Chapters the page held back have `pendingChars`; they are fetched as they come near. */
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  /** Only for a reader with no book page above it: otherwise the page's own copy is used. */
  entries?: ManifestEntry[]
  blocksByChapter?: Map<string, ReaderBlock[]>
  /** What the reader has marked in this book, from the server. */
  marks?: ReaderMark[]
}) {
  // The player's entries when they are shared, the server snapshot when this
  // is rendered alone. Without this the highlight is apportioned with the
  // durations of whichever voice the page was rendered with.
  const t = useTranslations('reader')
  const live = useBookEntriesValue(entries)
  const timeline = useLocalTimeline(live)
  const chunkIndex = usePagePlayer((s) => s.chunkIndex)

  // The chapter on screen and the chapter under the narration are the two
  // places the reader is; the chapters beside them are brought in.
  const viewed = useViewedBook()
  const viewChapterId = useReaderStore((s) => s.viewChapterId)
  const narratedChapterId =
    shippedChunks.find((c) => c.index === chunkIndex)?.chapterId ??
    chapterAt(viewed?.chapterStarts ?? [], chunkIndex)?.chapterId
  const { chapters, chunks, blocksByChapter } = useLazyChapters({
    bookId: viewed?.bookId,
    chapters: shippedChapters,
    chunks: shippedChunks,
    blocksByChapter: shippedBlocks,
    centers: [viewChapterId, narratedChapterId],
  })

  const slot = useMemo(
    () => timeline.slots.find((s) => s.chunkIndex === chunkIndex) ?? null,
    [timeline, chunkIndex],
  )

  const voiceId = usePagePlayer((s) => s.voiceId)
  const wordTimings = useChunkTimings(timeline, chunkIndex, voiceId)
  const playing = usePagePlayer((s) => s.isPlaying)
  const wordHighlight = useReaderStore((s) => s.wordHighlight)
  // The word underline reads the audio element's clock, which belongs to
  // whatever the transport carries - not to a book that is only being viewed.
  const carried = usePageCarried()
  useWordHighlight({
    chunkId: slot?.chunkId ?? null,
    chunkIndex,
    timings: wordTimings,
    playing,
    enabled: wordHighlight && carried,
  })

  // Selected, not derived from a subscription to offsetMs. offsetMs moves
  // on every timeupdate - four times a second - and subscribing to it
  // re-rendered the whole book that often: ~10,000 spans, 100-160ms a
  // time, which was the read-along's stutter. The sentence changes every
  // few SECONDS, and a selector that returns it re-renders only then.
  const activeSentence = usePagePlayer((s) =>
    slot && s.chunkIndex === slot.chunkIndex
      ? activeSentenceIndex(slot.sentenceOffsets, s.offsetMs, slot.durationMs, wordTimings)
      : -1,
  )

  // Keyed on the narrated line, so the page follows the narration and not
  // every unrelated re-render - and this component re-renders often, because
  // offsetMs changes on every timeupdate.
  const narrationKey = `${chunkIndex}:${activeSentence}`
  // The store outlives the reader: a reader who took the page in the last
  // book (or touched the screen while this one loaded) left following off,
  // and the book then opened at its first page instead of the saved place.
  useEffect(() => {
    useReaderStore.getState().setFollowing(true)
  }, [])
  const placeBookId = viewed?.bookId
  const savedWord = useCallback(() => readingPlaceTarget(placeBookId, chunkIndex), [placeBookId, chunkIndex])
  const { following, resume } = useFollowScroll(narrationKey, playing, savedWord)
  const narrationInView = useNarrationInView(narrationKey)
  // The running head and the contents list name the chapter on screen.
  useViewedChapter()

  // Whether the narrated line is off screen - the rail's own condition.
  // Whether there is room for the rail is railPlacement's, below.
  const scrolledAway = !narrationInView

  /**
   * What the narration is saying right now, for the margin rail.
   *
   * The sentence when there is one, the whole passage when the chunk was
   * ingested without sentence offsets - the same fallback the scroll target
   * uses, so the rail and the page never disagree about what is being read.
   */
  const narrating = useMemo(() => {
    const chunk = chunks.find((c) => c.index === chunkIndex)
    if (!chunk) return null
    const offsets = chunk.sentenceOffsets
    const offset = activeSentence >= 0 ? offsets?.[activeSentence] : undefined
    const text = (offset ? chunk.rawText.slice(offset.start, offset.end) : chunk.rawText).trim()
    return text || null
  }, [chunks, chunkIndex, activeSentence])

  // The rail renders only when there is a narrated line to put in it, so
  // this is the honest test of whether anything is leading the reader back.
  //
  // Only where it fits beside the column (never on a phone), and not while
  // a sheet is open: the Audio Studio slides over exactly this margin.
  // readerRef is also the root the selection is measured against (useMarks).
  const readerRef = useRef<HTMLDivElement | null>(null)
  const railPlacement = useRailPlacement(readerRef)
  const modalOpen = useModalOpen()
  // In Pages from md up the notes stand beside their columns, at any width:
  // a spread has its own margins and gutter. A phone's page has no room for
  // one, so it keeps the glyph in the text.
  const inPages = useReaderView((s) => s.pages)
  const [roomy, setRoomy] = useState(false)
  useEffect(() => {
    if (!window.matchMedia) return
    const q = window.matchMedia('(min-width: 768px)')
    const update = () => setRoomy(q.matches)
    update()
    q.addEventListener('change', update)
    return () => q.removeEventListener('change', update)
  }, [])
  const pagesMargin = inPages && roomy
  const railVisible = playing && scrolledAway && Boolean(narrating) && railPlacement !== null && !modalOpen
  // The rail keeps its last place while it leaves, as it keeps its line.
  const railAt = useRef(railPlacement)
  if (railPlacement) railAt.current = railPlacement

  // Only when there is somewhere to go back TO: a passage with audio. On a
  // book with nothing generated, any wheel used to raise a permanent pill
  // that led to the first line of a book nobody could hear.
  //
  // Then simply whenever the narrated line is off screen, in either view.
  // It used to need follow mode off as well, so a reader who dragged the
  // scroll bar - which no wheel or key reports - was left with no way back.
  // The one exception is the page carrying the reader to the line itself
  // (following, mid-glide): that is the way back already under way, and is
  // what a click on the pill starts.
  //
  // And only while the audio is playing: paused, there is no narration to go
  // back to, and the pill is just a button over the page.
  const offerBack = playing && Boolean(slot?.generated) && !narrationInView && !(following && gliding())

  // Which way the narration is from here, so the pill can point at it.
  const [direction, setDirection] = useState<'up' | 'down'>('down')
  useEffect(() => {
    if (!offerBack) return
    let frame: number | null = null
    const measure = () => {
      frame = null
      const el = narratedElement()
      if (!el) return
      const area = readingArea()
      // Relative to the pill, which sits at the foot of the screen: the
      // narration is only "down" when it is below what can be seen.
      // Compared against the reading line instead, a line still on screen
      // but lower than a third of the way down was pointed at as below.
      setDirection(el.getBoundingClientRect().top > area.top + area.height ? 'down' : 'up')
    }
    const onScroll = () => {
      if (frame === null) frame = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [offerBack, narrationKey])

  const pill = usePresence<HTMLButtonElement>(offerBack, { direction: 'down' })
  const rail = usePresence<HTMLElement>(railVisible, { direction: 'fade' })
  // The rail keeps saying the last line while it leaves.
  const railText = useRef<string | null>(null)
  if (narrating) railText.current = narrating

  /** The passages that can actually be listened from. */
  const playableChunkIndexes = useMemo(
    () => new Set(timeline.slots.filter((s) => s.generated).map((s) => s.chunkIndex)),
    [timeline],
  )

  /**
   * Listen from the part of the passage that was clicked, not from the
   * passage's top. A chunk runs to ~900 characters and regularly covers
   * three paragraphs; see useListenFrom for why the map is shared.
   */
  const onJumpToChunk = useListenFrom(timeline)

  /**
   * A click on the words offers "Play from here" at the click; only that
   * plays. The margin bar, a control that says what it does, plays at once.
   */
  const [offer, setOffer] = useState<{ chunkIndex: number; charOffset: number; at: ClickPoint } | null>(null)
  const onAskToListen = useCallback(
    (chunkIndex: number, charOffset: number, at?: ClickPoint) => {
      if (at) setOffer({ chunkIndex, charOffset, at })
      else {
        setOffer(null)
        void onJumpToChunk(chunkIndex, charOffset)
      }
    },
    [onJumpToChunk],
  )
  const closeOffer = useCallback(() => setOffer(null), [])

  /**
   * "No audio for this passage yet", for a click on one that has none.
   * Only once the book has some audio: before that nothing in the text is
   * clickable, and a note on every tap would answer a question nobody asked.
   * A nonce rather than a flag, so a second click restarts the timer.
   *
   * Only for a passage that WILL have audio - one on the timeline. A figure
   * caption or a page of back matter is never narrated, and "no audio for
   * this passage yet" there promises something that is not coming.
   */
  const [unvoicedAt, setUnvoicedAt] = useState(0)
  const onUnvoiced = useMemo(() => {
    if (playableChunkIndexes.size === 0) return undefined
    const spoken = new Set(timeline.slots.map((s) => s.chunkIndex))
    return (chunkIndex: number) => {
      if (spoken.has(chunkIndex)) setUnvoicedAt((n) => n + 1)
    }
  }, [playableChunkIndexes, timeline])
  const [unvoicedShown, setUnvoicedShown] = useState(false)
  useEffect(() => {
    if (unvoicedAt === 0) return
    setUnvoicedShown(true)
    const id = window.setTimeout(() => setUnvoicedShown(false), UNVOICED_NOTE_MS)
    return () => window.clearTimeout(id)
  }, [unvoicedAt])
  const unvoicedNote = usePresence<HTMLParagraphElement>(unvoicedShown, { direction: 'fade' })

  // The notes index slices its text from these; see marksStore.
  const setChunks = useMarksStore((s) => s.setChunks)
  useEffect(() => {
    setChunks(chunks)
    // The store outlives the page: leaving this book for another must not
    // leave its chunks sitting in the store for the next reader to flash.
    return () => setChunks([])
  }, [chunks, setChunks])

  const { marks, target, selectionStart, pick, note, remove, dismiss } = useMarks(initialMarks, readerRef)

  // The note glyph on a noted mark opens the note in full here. The id, not
  // the mark: the mark is looked up when shown, so a note edited while it is
  // open is the note that is read. `openNote` is what the margin notes of
  // wide screens open a note with, too.
  const [openNote, setOpenNote] = useState<string | null>(null)
  const onOpenNote = useCallback((markId: string) => setOpenNote(markId), [])
  const closeNote = useCallback(() => setOpenNote(null), [])
  const noted = openNote ? marks.find((m) => m.id === openNote) : undefined
  // The notes that get a marker in the margin, where there is one to get.
  const notedMarks = useMemo(() => marks.filter((m) => m.note?.trim()), [marks])
  const notedWords = noted
    ? chunks.find((c) => c.id === noted.chunkId)?.rawText.slice(noted.start, noted.end).trim()
    : undefined
  // The sheet keeps showing the note while it plays out, rather than going
  // blank as it leaves - the way the popover holds its last target.
  const lastNote = useRef<{ text: string; words?: string } | null>(null)
  if (noted?.note) lastNote.current = { text: noted.note, words: notedWords }
  const shownNote = lastNote.current

  // The mark popover plays out when it closes, still showing the mark it
  // was about rather than going blank.
  const popover = usePresence<HTMLDivElement>(Boolean(target), { direction: 'fade', duration: 120 })
  // A touch screen gets the docked bar: see MarkPopover's `docked`.
  const [docked, setDocked] = useState(false)
  useEffect(() => {
    if (!window.matchMedia) return
    const q = window.matchMedia('(pointer: coarse)')
    const update = () => setDocked(q.matches)
    update()
    q.addEventListener('change', update)
    return () => q.removeEventListener('change', update)
  }, [])
  const lastTarget = useRef(target)
  if (target) lastTarget.current = target
  const shownTarget = target ?? lastTarget.current

  // Listening from here, offered beside the mark popover when this device
  // has the audio: from the word that was tapped inside a mark, or from the
  // start of a fresh selection. On a desktop it sits on top of the popover;
  // on a touch screen, where the popover is a bar along the bottom, at the
  // word, as everywhere else.
  const listenFrom = target?.listenAt ?? target?.mark ?? selectionStart
  const listenChunk = listenFrom ? chunks.find((c) => c.id === listenFrom.chunkId) : undefined
  const canListen = Boolean(listenFrom && listenChunk && playableChunkIndexes.has(listenChunk.index))
  const [popoverBox, setPopoverBox] = useState<{ x: number; top: number; bottom: number } | null>(null)
  // The target the offer was put away for; a new tap is a new target.
  const [playPutAway, setPlayPutAway] = useState<unknown>(null)
  const playAnchor = docked
    ? target?.tap
      ? { at: target.tap }
      : target
        ? { anchor: { x: target.x, top: target.top, bottom: target.top } }
        : null
    : popoverBox
      ? { anchor: popoverBox }
      : null
  const listen = () => {
    if (!listenFrom || !listenChunk) return
    const at = 'start' in listenFrom ? listenFrom.start : 0
    dismiss()
    void onJumpToChunk(listenChunk.index, at)
  }

  return (
    <>
      {/* The root the selection is measured against. Anything outside it -
          the transport, the sidebar - must not be markable. */}
      <div
        ref={readerRef}
        className="relative"
        // With room in the margin the notes stand there, beside their lines,
        // and the glyphs inside the text are hidden (see globals.css).
        data-notes-in-margin={railPlacement || pagesMargin ? '' : undefined}
      >
        <HaloProvider value={playing}>
        <ReaderPane
        chapters={chapters}
        chunks={chunks}
        activeChunkIndex={chunkIndex}
        activeSentence={activeSentence}
          blocksByChapter={blocksByChapter}
          onJumpToChunk={onAskToListen}
          playableChunkIndexes={playableChunkIndexes}
          onUnvoiced={onUnvoiced}
          marks={marks}
          onOpenNote={onOpenNote}
          imageIds={imageIds}
          bookCss={bookCss}
          zoomImages={zoomImages}
        />
        </HaloProvider>
        {pagesMargin ? (
          <NoteMarkers root={readerRef} marks={notedMarks} room={PAGES_NOTE_ROOM} pages onOpenNote={onOpenNote} />
        ) : railPlacement ? (
          <NoteMarkers root={readerRef} marks={notedMarks} room={railPlacement.width} onOpenNote={onOpenNote} />
        ) : null}
      </div>

      {/* Always mounted, like the other sheets: Close, Esc and the backdrop
          go through dialog.close(), which is what returns focus to the glyph
          and plays the sheet's exit. The title is not just "Note" because
          the popover's note field answers to that word. */}
      <Sheet open={Boolean(noted?.note)} onClose={closeNote} title={t('highlight.noteTitle')}>
        {shownNote ? (
          <>
            {shownNote.words ? (
              <blockquote className="mb-4 border-l-2 border-rule-strong pl-3 text-[15px] italic leading-relaxed text-ink-soft">
                {t('highlight.passageQuote', { words: shownNote.words })}
              </blockquote>
            ) : null}
            <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{shownNote.text}</p>
          </>
        ) : null}
      </Sheet>

      {offer ? (
        <PlayFromHere
          // A new click is a new popover, placed and animated afresh.
          key={`${offer.at.x}:${offer.at.y}`}
          at={offer.at}
          onDismiss={closeOffer}
          onPlay={() => {
            setOffer(null)
            void onJumpToChunk(offer.chunkIndex, offer.charOffset)
          }}
        />
      ) : null}

      {target && canListen && playAnchor && playPutAway !== target ? (
        <PlayFromHere
          key={`${target.x}:${target.top}`}
          {...playAnchor}
          autoFocus={false}
          onDismiss={() => setPlayPutAway(target)}
          onPlay={listen}
        />
      ) : null}

      {popover.mounted && shownTarget ? (
        <MarkPopover
          ref={popover.ref}
          target={shownTarget}
          onPick={(c, st) => void pick(c, st)}
          onNote={(n) => void note(n)}
          onDelete={() => void remove()}
          onDismiss={dismiss}
          onPlaced={setPopoverBox}
          docked={docked}
        />
      ) : null}

      {/*
        The narration kept in sight once the passage itself has scrolled off.
        Only then: beside the line it describes it would be the same words
        twice.
      */}
      {!hideRail && rail.mounted && railText.current && railAt.current ? (
        <NarrationRail ref={rail.ref} text={railText.current} placement={railAt.current} onClick={resume} />
      ) : null}

      {/*
        Offered whenever the reader has left the narration, at every width.

        It used to stand down above 1280 on the grounds that the margin rail
        says the same thing better. It does say it better - it shows the
        words as well as leading back - but the two are in opposite corners
        and the handover depended on a breakpoint agreeing with a CSS class
        in another component. When that went wrong the only way back was
        invisible, which is a far worse failure than saying the same thing
        in two places.
      */}
      {unvoicedNote.mounted ? (
        <p
          ref={unvoicedNote.ref}
          role="status"
          data-chrome
          // In the pill's slot, and stacked above it when both are up.
          style={{
            bottom: `calc(var(${PLAYER_BAR_HEIGHT_VAR}, 0px) + ${offerBack ? '3.75rem' : '1rem'})`,
          }}
          className="m-rise pointer-events-none fixed left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-control border border-rule bg-ground px-3 py-1.5 font-text text-[13px] text-ink-soft shadow-float"
        >
          {t('highlight.noAudio')}
        </p>
      ) : null}

      {/* Wrapped rather than tagged: the button's own `press` transition
          would fight the one data-chrome carries. */}
      {pill.mounted ? (
        <div data-chrome>
        <button
          ref={pill.ref}
          type="button"
          onClick={resume}
          // Offset by the transport's MEASURED height, not a constant: the
          // scrubber drawer makes the bar two different heights, and a fixed
          // offset left this hidden behind it whenever the drawer was open.
          // The foot band's right, on the column's right edge; on a phone,
          // stacked above the menu button (see .back-to-narration).
          className="back-to-narration m-rise press fixed z-30 inline-flex h-9 items-center gap-2 glass glass-cloth pl-2.5 pr-3 font-text text-[13px] font-semibold"
        >
          <Ribbon tone="foil" className="h-5 w-[7px] ![color:var(--stamp)]" />
          {t('highlight.backToNarration')}
          {/* Points at where the narration actually is, and turns over when
              the reader scrolls past it. */}
          <span className="relative grid h-4 w-4 place-items-center overflow-hidden">
            <ArrowDown
              aria-hidden
              className={`absolute h-3.5 w-3.5 transition-[translate,opacity] duration-300 ease-[var(--ease-out)] ${
                direction === 'down' ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0 motion-reduce:translate-y-0'
              }`}
            />
            <ArrowUp
              aria-hidden
              className={`absolute h-3.5 w-3.5 transition-[translate,opacity] duration-300 ease-[var(--ease-out)] ${
                direction === 'up' ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-0 motion-reduce:translate-y-0'
              }`}
            />
          </span>
        </button>
        </div>
      ) : null}
    </>
  )
}
