'use client'

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { useTranslations } from 'next-intl'
import type { SampleBundle } from '@/lib/sample'
import type { NotesFormat } from '@/lib/export/notes-download'
import { ReaderPane, type ReaderChapter, type ReaderChunk, type ReaderMark } from '@/components/reader/ReaderPane'
import { MarkPopover, type PopoverTarget } from '@/components/reader/MarkPopover'
import { NoteMarkers } from '@/components/reader/NoteMarkers'
import { NotesFormatChoice } from '@/components/export/NotesFormatChoice'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import { ThemeScope } from '@/components/landing/stage/ThemeScope'
import { useMarks, type MarksApi } from '@/hooks/useMarks'
import { usePresence } from '@/hooks/usePresence'
import { createMarksStore } from '@/stores/marksStore'
import { FeatureSection } from '../FeatureSection'
import type { DemoStep } from '../useDemoLoop'

/** The tale the page is cut from: its title and first passage. */
const CHAPTER = 'c0'
const PASSAGE = 'c0-1'
/** The sentence the loop marks, and the note it writes on it. */
const SENTENCE = 'There was once a Prince who wanted to marry a Princess.'
const NOTE = 'Only a real one will do.'

/**
 * Ids and indexes of this page's own. ReaderPane writes `chapter-<index>`
 * and `chunk-<index>` into the DOM, and the hero shows the same tale: with
 * the sample's own numbers the page would carry each id twice, and anything
 * finding a passage by id would find whichever came first.
 */
const PREFIX = 'landing-marks-'
const INDEX_FROM = 9000

/** No marks to start from. One array, not a literal: useMarks re-seeds on identity. */
const NO_MARKS: ReaderMark[] = []

/** Waits, or gives up early when the loop stops. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

/**
 * Marks saved nowhere: each one is given an id and handed straight back,
 * as the server would, so useMarks runs exactly as it does in a book.
 */
function memoryMarksApi(): MarksApi {
  let n = 0
  return {
    create: async (fields) => ({ ...fields, id: `${PREFIX}mark-${(n += 1)}`, note: fields.note ?? null }),
    update: async () => true,
    remove: async () => true,
  }
}

/**
 * The page: the tale's title and its first passage up to the end of the
 * paragraph holding SENTENCE, renumbered (see PREFIX).
 *
 * Cut at that paragraph so the page fits its stage. The whole passage ran
 * to about twice the stage's height, and a stage that has to scroll takes
 * the wheel from a visitor passing over it (see ReaderStage's `scrollable`).
 */
function markingPage(sample: SampleBundle) {
  const source = sample.chunks.filter((c) => c.chapterId === CHAPTER && c.index <= indexOf(sample, PASSAGE))
  const last = source[source.length - 1]
  const lastStart = last?.charStart ?? 0
  const sentenceAt = last ? lastStart + last.rawText.indexOf(SENTENCE) : -1
  const paragraph = (sample.blocks[CHAPTER] ?? []).find((b) => b.start <= sentenceAt && sentenceAt < b.end)
  const until = paragraph?.end ?? last?.charEnd ?? 0
  const chapter = sample.chapters.find((c) => c.id === CHAPTER)
  const chapters: ReaderChapter[] = chapter ? [{ ...chapter, id: PREFIX + chapter.id, index: INDEX_FROM }] : []
  const chunks: ReaderChunk[] = source.map((c, i) => {
    // The passage itself is cut where its blocks are, offsets unchanged.
    const cut = c === last ? until - lastStart : c.rawText.length
    return {
      ...c,
      id: PREFIX + c.id,
      chapterId: PREFIX + c.chapterId,
      index: INDEX_FROM + i,
      rawText: c.rawText.slice(0, cut),
      sentenceOffsets: c.sentenceOffsets?.filter((o) => o.end <= cut),
      charEnd: c === last ? until : c.charEnd,
    }
  })
  const blocks = new Map([[PREFIX + CHAPTER, (sample.blocks[CHAPTER] ?? []).filter((b) => b.end <= until)]])
  // The finished mark the still frame shows.
  const passage = chunks.find((c) => c.id === PREFIX + PASSAGE)
  const at = passage?.rawText.indexOf(SENTENCE) ?? -1
  const still: ReaderMark[] =
    passage && at >= 0
      ? [{ id: `${PREFIX}still`, chunkId: passage.id, start: at, end: at + SENTENCE.length, colour: 'green', style: 'highlight', note: NOTE }]
      : NO_MARKS
  return { chapters, chunks, blocks, still }
}

const indexOf = (sample: SampleBundle, id: string) => sample.chunks.find((c) => c.id === id)?.index ?? -1

/** A touch screen marks from the docked bar, as ReaderWithHighlight decides it. */
function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(false)
  useEffect(() => {
    if (!window.matchMedia) return
    const q = window.matchMedia('(pointer: coarse)')
    const update = () => setCoarse(q.matches)
    update()
    q.addEventListener('change', update)
    return () => q.removeEventListener('change', update)
  }, [])
  return coarse
}

/** What the loop reaches into the demo for. */
type DemoHandle = {
  /** Root of the markable page. */
  root: HTMLElement | null
  /** The demo's own box, the popover included: the hero has a popover of its own. */
  box: HTMLElement | null
  /** Whether the page's selection is inside the demo's page. */
  ours(): boolean
  /** Closes the popover, drops every mark, and lets go of the selection if it is the demo's. */
  reset(): void
}

/**
 * The page and the real marking parts over it, wired the way
 * ReaderWithHighlight wires them, minus the player: useMarks on a store and
 * an API of this demo's own, MarkPopover for the selection, NoteMarkers in
 * the margin, and below the page the format choice the Notes sheet and the
 * Studio export with.
 */
function MarksDemo({
  page,
  initial,
  exportShown,
  format,
  onFormat,
  handle,
  abandon = () => {},
}: {
  page: ReturnType<typeof markingPage>
  initial: ReaderMark[]
  exportShown: boolean
  format: NotesFormat
  onFormat: (f: NotesFormat) => void
  handle?: Ref<DemoHandle>
  /**
   * Starts this demo afresh (a new key): how its popover is closed when the
   * selection is not its own, since dismiss() would let go of that too.
   */
  abandon?: () => void
}) {
  const t = useTranslations('landing')
  const root = useRef<HTMLDivElement | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const [store] = useState(createMarksStore)
  const [api] = useState(memoryMarksApi)
  const { marks, target: marksTarget, pick, note, remove, dismiss } = useMarks(initial, root, { api, store })
  // A popover put away by a scroll (see below) while useMarks still holds
  // it: hidden until useMarks opens another.
  const [scrolledAway, setScrolledAway] = useState<PopoverTarget | null>(null)
  const target = marksTarget && marksTarget !== scrolledAway ? marksTarget : null
  const shownNow = useRef(target)
  shownNow.current = target
  const open = useRef(false)
  open.current = Boolean(target)

  const ours = useCallback(() => {
    const sel = window.getSelection()
    return Boolean(sel && !sel.isCollapsed && root.current?.contains(sel.getRangeAt(0).commonAncestorContainer))
  }, [])
  /**
   * Closes the popover. dismiss() lets go of the whole page's selection, so
   * it is used only when that selection is this demo's; otherwise the demo
   * starts afresh, which takes the popover with it.
   */
  const close = useCallback(() => {
    if (ours()) dismiss()
    else if (open.current) abandon()
  }, [ours, dismiss, abandon])

  // groupOf (in useMarks) reads the passages from the store.
  useEffect(() => store.getState().setChunks(page.chunks), [store, page.chunks])

  useImperativeHandle(
    handle,
    () => ({
      get root() {
        return root.current
      },
      get box() {
        return box.current
      },
      ours,
      reset() {
        close()
        store.getState().setMarks([])
      },
    }),
    [ours, close, store],
  )

  const notedMarks = useMemo(() => marks.filter((m) => m.note?.trim()), [marks])
  const docked = useCoarsePointer()
  const popover = usePresence<HTMLDivElement>(Boolean(target), { direction: 'fade', duration: 120 })
  const lastTarget = useRef(target)
  if (target) lastTarget.current = target
  const shownTarget = target ?? lastTarget.current
  const exportRow = usePresence<HTMLDivElement>(exportShown, { direction: 'fade' })

  // The card is fixed to the window while the words move with the page (or
  // the stage), so it would drift over whatever scrolls under it: a scroll
  // closes it. The docked bar is pinned to the stage and stays.
  //
  // Only the card: the marks stay. Over our own selection that is
  // dismiss(); otherwise (a mark being edited, nothing of ours selected)
  // it is put away here, since dismiss() would let go of the visitor's
  // selection and starting afresh would take the marks with it.
  const putAway = useCallback(() => {
    if (ours()) dismiss()
    else setScrolledAway(shownNow.current)
  }, [ours, dismiss])
  const shown = Boolean(target) && !docked
  useEffect(() => {
    if (!shown) return
    const scroller = root.current?.closest('.reader-stage-scroller')
    const opts = { passive: true } as const
    window.addEventListener('scroll', putAway, opts)
    scroller?.addEventListener('scroll', putAway, opts)
    return () => {
      window.removeEventListener('scroll', putAway)
      scroller?.removeEventListener('scroll', putAway)
    }
  }, [shown, putAway])

  const markPopover =
    popover.mounted && shownTarget ? (
      <MarkPopover
        ref={popover.ref}
        target={shownTarget}
        onPick={(c, st) => void pick(c, st)}
        onNote={(n) => void note(n)}
        onDelete={() => void remove()}
        onDismiss={dismiss}
        docked={docked}
        focusNote={false}
      />
    ) : null

  return (
    <div ref={box}>
      {/* As tall as the page, however narrow the column: a fixed height
          either cut the page off or left a scroller that took the wheel. */}
      <ReaderStage theme="light" height="auto" label={t('features.highlightsNotes.example')}>
        <div ref={root} className="relative" data-notes-in-margin="">
          {/* Room on the right for the note markers, which stand beside the
              column, and at the foot for the docked bar on a touch screen. */}
          <div className="pb-20 pl-6 pr-14 pt-10 sm:pl-10">
            <ReaderPane
              chapters={page.chapters}
              chunks={page.chunks}
              blocksByChapter={page.blocks}
              marks={marks}
              onOpenNote={noteOpensNothing}
              zoomImages={false}
            />
          </div>
          <NoteMarkers root={root} marks={notedMarks} room={48} onOpenNote={noteOpensNothing} />
        </div>
        {/* Docked, the bar pins to the stage's foot: the stage is the
            containing block for anything fixed inside it. */}
        {docked ? markPopover : null}
      </ReaderStage>
      {/* The card follows the words in window coordinates, so it sits
          outside the stage, whose transform would offset it. */}
      {docked ? null : <ThemeScope theme="light">{markPopover}</ThemeScope>}
      <div className="mt-4 h-8">
        {exportRow.mounted ? (
          <div ref={exportRow.ref} className="m-fade flex items-center gap-3">
            <span className="font-text text-[0.875rem] text-ink-soft">{t('features.highlightsNotes.exportAs')}</span>
            <NotesFormatChoice value={format} onChange={onFormat} />
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** The note sheet belongs to the reader; on the landing the margin preview is the note. */
const noteOpensNothing = () => {}

/** Sets a textarea's text as typing does, so React's onChange sees it. */
function typeInto(el: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * "Highlight, take notes, export them": a page of the sample marked with
 * the reader's own marking code, saved nowhere.
 *
 * useMarks runs here with an API that keeps marks in memory and a store of
 * this demo's own (see useMarks' `api` and `store`), so nothing reaches the
 * server, and the hero's reader - which uses the app's marks store - never
 * sees these marks or has its own cleared. Marks on a page read from blocks
 * are elements, not CSS highlights; the one shared highlight name on the
 * landing is the hero's word underline, which this page never paints.
 *
 * The loop works the page as a reader would: it selects the sentence in
 * the DOM and releases (a mouseup, what useMarks listens for), presses a
 * colour in the popover, presses the new mark, opens the note box, types a
 * note and saves it, then shows the export choice and flips it to Markdown.
 * A touch screen shows the docked bar instead of the card, as the reader
 * does. If the visitor has text of their own selected the loop leaves the
 * selection alone and that round shows nothing. Stopping the loop closes
 * the popover, clears the marks, and lets go of the demo's selection.
 */
export function HighlightsNotes({ sample }: { sample: SampleBundle }) {
  const t = useTranslations('landing')
  const page = useMemo(() => markingPage(sample), [sample])
  const demo = useRef<DemoHandle | null>(null)
  const [exportShown, setExportShown] = useState(false)
  const [format, setFormat] = useState<NotesFormat>('pdf')
  // Bumped to start the demo afresh: see MarksDemo's `abandon`.
  const [round, setRound] = useState(0)
  const abandon = useCallback(() => setRound((r) => r + 1), [])

  const reset = useCallback(() => {
    demo.current?.reset()
    setExportShown(false)
    setFormat('pdf')
  }, [])
  useEffect(() => () => reset(), [reset])

  const steps = useMemo<DemoStep[]>(() => {
    const root = () => demo.current?.root ?? null
    const popover = () => demo.current?.box?.querySelector<HTMLElement>('[role="dialog"]') ?? null
    const press = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.click()

    /** Selects the sentence and lets go, as a reader's drag ends. */
    const select = () => {
      const el = root()
      const sel = window.getSelection()
      if (!el || !sel) return
      // The visitor's own selection is theirs: this round passes.
      if (!sel.isCollapsed && !el.contains(sel.getRangeAt(0).commonAncestorContainer)) return
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const at = (n as Text).data.indexOf(SENTENCE)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(n, at)
        range.setEnd(n, at + SENTENCE.length)
        sel.removeAllRanges()
        sel.addRange(range)
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        return
      }
    }

    return [
      {
        run(signal) {
          reset()
          signal.addEventListener('abort', reset, { once: true })
        },
        holdMs: 1000,
      },
      { run: select, holdMs: 1400 },
      {
        // Marking lets go of the selection; if it is no longer the demo's
        // (the visitor has selected something meanwhile), this round passes.
        run: () => {
          if (demo.current?.ours()) press(popover()?.querySelector('[data-demo="colour-green"]'))
        },
        holdMs: 1400,
      },
      // The new mark, pressed: the popover comes back to edit it.
      { run: () => press(root()?.querySelector('[data-mark]')), holdMs: 700 },
      { run: () => press(popover()?.querySelector('[data-demo="add-note"]')), holdMs: 400 },
      {
        async run(signal) {
          for (let i = 1; i <= NOTE.length && !signal.aborted; i += 1) {
            const box = popover()?.querySelector('textarea')
            if (!box) return
            typeInto(box, NOTE.slice(0, i))
            await pause(45, signal)
          }
        },
        holdMs: 600,
      },
      {
        run: () => press(popover()?.querySelector('[data-demo="save-note"]')),
        holdMs: 1400,
      },
      { run: () => setExportShown(true), holdMs: 1300 },
      { run: () => setFormat('markdown'), holdMs: 2200 },
      { run: reset, holdMs: 800 },
    ]
  }, [reset])

  return (
    <FeatureSection
      id="highlights-notes"
      title={t('features.highlightsNotes.title')}
      lines={
        <>
          <p>{t('features.highlightsNotes.line1')}</p>
          <p>{t('features.highlightsNotes.line2')}</p>
          <p>{t('features.highlightsNotes.line3')}</p>
        </>
      }
      steps={steps}
      demo={
        <MarksDemo
          key={round}
          page={page}
          initial={NO_MARKS}
          exportShown={exportShown}
          format={format}
          onFormat={setFormat}
          handle={demo}
          abandon={abandon}
        />
      }
      still={<MarksDemo page={page} initial={page.still} exportShown format="pdf" onFormat={() => {}} />}
    />
  )
}
