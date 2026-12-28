'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReaderMark } from '@/components/reader/ReaderPane'
import type { PopoverTarget } from '@/components/reader/MarkPopover'
import { rangesFromSelection } from '@/lib/reader/selection'
import { caretPoint, htmlChunkRange, htmlPointToChunk } from '@/lib/reader/html-chapters'
import { chunkPlaceAt } from '@/lib/reader/chunk-range'
import { groupOf } from '@/lib/reader/mark-groups'
import { useMarksStore, type MarksStore } from '@/stores/marksStore'
import type { ChunkRange } from '@/lib/reader/selection'

/**
 * The passage character under a click, in either layout: the book's own
 * markup (a painted chapter, resolved through its text index) or the
 * rendered pieces of a passage.
 */
function clickedPlace(x: number, y: number): { chunkId: string; start: number } | undefined {
  const point = caretPoint(x, y)
  if (!point) return undefined
  const html = htmlPointToChunk(point.node, point.offset)
  if (html) return { chunkId: html.chunk.id, start: html.offset }
  return chunkPlaceAt(point.node, point.offset) ?? undefined
}

/**
 * Where the popover for a tapped mark stands: on the line that was tapped,
 * as for a double-clicked word. A mark can run across paragraphs and
 * columns, so its own box puts the popover at the top of all of it, far
 * from the words that were tapped.
 */
function tappedLine(e: MouseEvent): { x: number; top: number; bottom: number } {
  return { x: e.clientX, top: e.clientY - 14, bottom: e.clientY + 14 }
}

/** How long a touch selection must hold still before the bar follows it. */
const SELECTION_SETTLE_MS = 250

/** The fields a mark is saved with, and the ones an edit can change. */
type MarkFields = Pick<ReaderMark, 'colour' | 'style'> & { note?: string | null }

/**
 * Where marks are saved. Each call settles to the saved row (create) or
 * whether the save landed (update, remove), and may reject; useMarks
 * treats a rejection as a save that failed.
 */
export type MarksApi = {
  create(fields: ChunkRange & MarkFields): Promise<ReaderMark | null>
  update(id: string, patch: Partial<MarkFields>): Promise<boolean>
  remove(id: string): Promise<boolean>
}

/** The reader's marks API: the rows the signed-in reader keeps on the server. */
export const serverMarksApi: MarksApi = {
  create: (fields) =>
    fetch('/api/marks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    }).then((res) => (res.ok ? (res.json() as Promise<ReaderMark>) : null)),
  update: (id, patch) =>
    fetch(`/api/marks/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((res) => res.ok),
  remove: (id) => fetch(`/api/marks/${id}`, { method: 'DELETE' }).then((res) => res.ok),
}

/**
 * The reader's marks, and the popover that makes them.
 *
 * Optimistic: a highlight appears the instant it is asked for and is
 * reconciled with the server's row afterwards. Marking is a reflex in
 * the middle of reading, and a colour that arrives 200ms later has
 * already broken the sentence.
 *
 * `api` and `store` are for the landing page's demo, which runs this
 * beside the hero's reader: its marks are saved nowhere and kept in a
 * store of its own. Both must stay the same for the life of the hook.
 */
export function useMarks(
  initial: ReaderMark[],
  rootRef: { current: HTMLElement | null },
  { api = serverMarksApi, store = useMarksStore }: { api?: MarksApi; store?: MarksStore } = {},
) {
  const storeMarks = store((s) => s.marks)
  const setMarks = store((s) => s.setMarks)
  const [seeded, setSeeded] = useState(false)
  const [target, setTarget] = useState<PopoverTarget | null>(null)
  const pending = useRef<ChunkRangeSet | null>(null)
  // Where a fresh selection begins, for "Listen from here". State beside the
  // ref because the popover needs it at render time and a ref read there
  // would go stale; null whenever the popover is about a mark instead.
  const [selectionStart, setSelectionStart] = useState<{ chunkId: string; start: number } | null>(null)

  // The store outlives the page: leaving this book for another must not
  // leave its marks sitting in the store for the next reader to flash.
  // Seeded in an effect, never during render: on the server the store is
  // one module shared by every request, so a render-time write would hand
  // one reader's marks to the next reader's page.
  //
  // Seeded again whenever the server hands down a new snapshot (a refreshed
  // server component - every hot reload in development). That snapshot can
  // have been read before a save of ours committed - and can arrive before
  // the save's response or after it - so it may still show the old colour, no
  // note, or a mark that was deleted. Taking it as it is undid the change on
  // screen while the save went through, and only a reload showed it.
  //
  // So each edit records what the server's row should look like once it has
  // it (`expected`), and a snapshot is taken for that mark only when its row
  // matches, or when the edit is older than EXPECT_MS: a save that never
  // lands must not pin the page to a change the server does not have. The
  // latest edit wins; edits to one mark merge.
  const expected = useRef(new Map<string, Expected>())
  useEffect(() => {
    const next = seedFromServer(initial, store.getState().marks, expected.current, Date.now())
    setMarks(next)
    setSeeded(true)
  }, [initial, setMarks, store])
  useEffect(() => () => setMarks([]), [setMarks])

  /**
   * Makes an edit and saves it. The page keeps its own version of the mark
   * until a snapshot has it; a save that fails drops that, so the next
   * snapshot puts the page right.
   */
  const write = useCallback(async (id: string, expect: Expected['expect'], save: () => Promise<boolean>) => {
    const before = expected.current.get(id)
    const entry: Expected = {
      expect:
        expect === 'deleted' || !before || before.expect === 'deleted' ? expect : { ...before.expect, ...expect },
      until: Date.now() + EXPECT_MS,
    }
    expected.current.set(id, entry)
    const ok = await save().catch(() => false)
    if (!ok && expected.current.get(id) === entry) expected.current.delete(id)
  }, [])

  // The prop until the store is seeded: the store's server snapshot is
  // empty, so reading it first rendered the book with no highlights until
  // hydration finished - and never, if the script failed.
  const marks = seeded ? storeMarks : initial

  /**
   * Every mark stored for the selection `mark` belongs to. A selection
   * crossing a passage boundary is saved as one mark per passage, and
   * editing only the half that was clicked left the other half behind in
   * its old colour, or on the page after Remove.
   */
  const selectionOf = useCallback(
    (mark: ReaderMark) => groupOf(mark, marks, store.getState().chunks),
    [marks, store],
  )
  /**
   * What the popover is shown for a selection: its first mark, which holds
   * its place and its note, with any note a later half carries (marks
   * saved before notes were kept to the first) joined on.
   */
  const shownFor = useCallback(
    (mark: ReaderMark): ReaderMark => {
      const group = selectionOf(mark)
      const note = group.map((m) => m.note).filter((n) => n?.trim()).join('\n\n') || null
      return { ...group[0], note }
    },
    [selectionOf],
  )

  /**
   * A finished selection inside the reader opens the popover above it.
   *
   * On a touch screen there is no "finished": the selection is made by a
   * long press and then adjusted with the system's handles, which send no
   * touchend to the page. There it follows selectionchange instead, once
   * the selection has held still for a moment, and the popover is the
   * docked bar (MarkPopover's `docked`), so it updates as the handles move.
   */
  useEffect(() => {
    const onUp = () => {
      const sel = window.getSelection()
      const root = rootRef.current
      if (!sel || sel.isCollapsed || !root) return
      const range = sel.getRangeAt(0)
      if (!root.contains(range.commonAncestorContainer)) return

      const ranges = rangesFromSelection(root, range)
      if (ranges.length === 0) return

      const box = range.getBoundingClientRect()

      // A selection that lands on exactly the words an existing mark
      // already covers is not a new mark - it is the reader re-selecting
      // what is already there, almost always to change it. Without this,
      // dragging over a highlighted sentence filed a second row for the
      // same range instead of reopening the first. A selection spanning
      // several chunks, or one that starts or ends anywhere else, still
      // becomes its own draft.
      // Across passages, the same holds for the whole selection: every
      // range landing exactly on one of its marks.
      const matches = (m: ReaderMark, r: ChunkRangeSet[number]) =>
        m.chunkId === r.chunkId && m.start === r.start && m.end === r.end
      const first = marks.find((m) => !m.id.startsWith('draft-') && matches(m, ranges[0]))
      const group = first ? selectionOf(first) : []
      const same =
        first && group.length === ranges.length && ranges.every((r, i) => matches(group[i], r)) ? first : undefined
      if (same) {
        pending.current = null
        setSelectionStart(null)
        setTarget({ x: box.left + box.width / 2, top: box.top, bottom: box.bottom, mark: shownFor(same) })
        return
      }

      pending.current = ranges
      setSelectionStart({ chunkId: ranges[0].chunkId, start: ranges[0].start })
      setTarget({ x: box.left + box.width / 2, top: box.top, bottom: box.bottom })
    }
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
    let settle: ReturnType<typeof setTimeout> | undefined
    const onChange = () => {
      clearTimeout(settle)
      settle = setTimeout(onUp, SELECTION_SETTLE_MS)
    }
    document.addEventListener('mouseup', onUp)
    if (coarse) document.addEventListener('selectionchange', onChange)
    else document.addEventListener('touchend', onUp)
    return () => {
      clearTimeout(settle)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('selectionchange', onChange)
      document.removeEventListener('touchend', onUp)
    }
  }, [rootRef, marks, selectionOf, shownFor])

  /** Tapping an existing mark reopens it, rather than making a second one. */
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.('[data-mark]')
      if (!el) return openPaintedMark(e)
      const id = el?.getAttribute('data-mark')
      // A draft has no row to edit yet; it becomes clickable once the save
      // lands a moment later.
      if (!id || id.startsWith('draft-')) return
      const mark = marks.find((m) => m.id === id)
      if (!mark) return
      pending.current = null
      setSelectionStart(null)
      setTarget({
        ...tappedLine(e),
        mark: shownFor(mark),
        listenAt: clickedPlace(e.clientX, e.clientY),
        tap: { x: e.clientX, y: e.clientY },
      })
    }
    /**
     * In a chapter shown in the book's own markup a mark is painted, not an
     * element, so the click is matched to it by where it landed in the text.
     */
    const openPaintedMark = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-html-chapter]')) return
      if (!window.getSelection()?.isCollapsed) return
      const point = caretPoint(e.clientX, e.clientY)
      const found = point ? htmlPointToChunk(point.node, point.offset) : null
      if (!found) return
      // The latest mark wins where they overlap, as it does when painted.
      const mark = [...marks]
        .reverse()
        .find((m) => !m.id.startsWith('draft-') && m.chunkId === found.chunk.id && found.offset >= m.start && found.offset < m.end)
      const range = mark ? htmlChunkRange(mark.chunkId, mark.start, mark.end) : null
      if (!mark || !range) return
      pending.current = null
      setSelectionStart(null)
      setTarget({
        ...tappedLine(e),
        mark: shownFor(mark),
        listenAt: { chunkId: found.chunk.id, start: found.offset },
        tap: { x: e.clientX, y: e.clientY },
      })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [marks, shownFor])

  const dismiss = useCallback(() => {
    setTarget(null)
    pending.current = null
    setSelectionStart(null)
    window.getSelection()?.removeAllRanges()
  }, [])

  // A mark is "fresh" while its drawing-in animation plays, then settles,
  // so it is not drawn in again the next time its passage re-renders.
  const settleFresh = useCallback(() => {
    window.setTimeout(() => {
      setMarks((m) => (m.some((x) => x.fresh) ? m.map((x) => (x.fresh ? { ...x, fresh: false } : x)) : m))
    }, 900)
  }, [setMarks])

  /**
   * Marks the pending selection, with a note if one was written first.
   *
   * On the page at once, reconciled with the server afterwards. It used to
   * wait for the save AND then refresh the whole server page - re-fetching
   * and re-laying-out every passage of the book - before the underline
   * appeared, which is why marking felt late. The store is this page's
   * truth; nothing on it needs the server's copy back.
   */
  const create = useCallback(
    async (colour: ReaderMark['colour'], style: ReaderMark['style'], text: string | null) => {
      const ranges = pending.current ?? []
      dismiss()
      // One row per chunk the selection touched - marking a sentence
      // that straddles a boundary is still marking one sentence. The note
      // goes on the first row only, or the notes index would list it once
      // per passage the selection crossed.
      const stamp = Date.now().toString(36)
      const drafts: ReaderMark[] = ranges.map((r, i) => ({
        id: `draft-${stamp}-${i}`,
        chunkId: r.chunkId,
        start: r.start,
        end: r.end,
        colour,
        style,
        note: i === 0 && text ? text : null,
        fresh: true,
      }))
      setMarks((m) => [...m, ...drafts])
      settleFresh()

      await Promise.all(
        ranges.map((r, i) =>
          api
            .create({ ...r, colour, style, ...(i === 0 && text ? { note: text } : {}) })
            .catch(() => null)
            .then((saved) => {
              const draft = drafts[i]
              // The server's row takes the draft's place - same range,
              // same colour, so nothing visibly changes. A save that failed
              // takes the draft away again, rather than leaving a mark that
              // would be gone on the next visit.
              //
              // If a snapshot already brought the committed row in, the
              // draft is dropped rather than turned into a second row with
              // the same id.
              //
              // And from here the row is one only this page holds, until a
              // snapshot has it: one read before the POST committed can
              // still arrive after it settles, and must not take the mark
              // the reader has just made.
              if (saved) {
                expected.current.set(saved.id, {
                  expect: { colour: saved.colour, style: saved.style, note: saved.note },
                  until: Date.now() + EXPECT_MS,
                })
              }
              setMarks((m) =>
                saved && !m.some((x) => x.id === saved.id)
                  ? m.map((x) => (x.id === draft.id ? { ...saved, fresh: x.fresh } : x))
                  : m.filter((x) => x.id !== draft.id),
              )
            }),
        ),
      )
    },
    [dismiss, setMarks, settleFresh, api],
  )

  const pick = useCallback(
    async (colour: ReaderMark['colour'], style: ReaderMark['style']) => {
      const existing = target?.mark
      if (existing) {
        const ids = new Set(selectionOf(existing).map((m) => m.id))
        // Drawn again as it changes: a new colour washes in, a new
        // underline is ruled across.
        setMarks((m) => m.map((x) => (ids.has(x.id) ? { ...x, colour, style, fresh: true } : x)))
        settleFresh()
        setTarget(null)
        await Promise.all(
          [...ids].map((id) =>
            write(id, { colour, style }, () => api.update(id, { colour, style })),
          ),
        )
        return
      }

      await create(colour, style, null)
    },
    [target, create, setMarks, settleFresh, write, selectionOf, api],
  )

  const note = useCallback(
    async (text: string) => {
      const existing = target?.mark
      // A note written on a passage not yet marked marks it: the first
      // colour, underlined - a note has to look different from a plain
      // highlight, or there is no seeing where the notes are. This returned
      // early instead, and the popover offers the note button on a fresh
      // selection - so the note, and the mark, were silently dropped.
      if (!existing) {
        await create('yellow', 'underline', text.trim() || null)
        return
      }
      // On the selection's first mark, where the index and the margin look
      // for it. A note a later half still carries (saved before notes were
      // kept to the first) is cleared, or it would be listed again.
      const group = selectionOf(existing)
      const notes = new Map<string, string | null>([[group[0].id, text]])
      for (const m of group.slice(1)) if (m.note) notes.set(m.id, null)
      setMarks((m) => m.map((x) => (notes.has(x.id) ? { ...x, note: notes.get(x.id) } : x)))
      setTarget(null)
      await Promise.all(
        [...notes].map(([id, value]) =>
          write(id, { note: value }, () => api.update(id, { note: value })),
        ),
      )
    },
    [target, create, setMarks, write, selectionOf, api],
  )

  const remove = useCallback(async () => {
    const existing = target?.mark
    if (!existing) return
    const ids = new Set(selectionOf(existing).map((m) => m.id))
    setMarks((m) => m.filter((x) => !ids.has(x.id)))
    setTarget(null)
    await Promise.all(
      [...ids].map((id) => write(id, 'deleted', () => api.remove(id))),
    )
  }, [target, setMarks, write, selectionOf, api])

  return { marks, target, selectionStart, pick, note, remove, dismiss }
}

type ChunkRangeSet = { chunkId: string; start: number; end: number }[]

/** How long the page keeps its own edit of a mark while the server's row does not show it. */
const EXPECT_MS = 10_000

/** What the server's row for a mark should be once our latest edit to it has landed. */
type Expected = { expect: Partial<ReaderMark> | 'deleted'; until: number }

const same = (a: unknown, b: unknown) => (a ?? '') === (b ?? '')

/**
 * The server's marks, with this page's own version kept for each mark whose
 * latest edit the server's row does not show yet (and is not too old to
 * wait for), and for drafts, whose POST no snapshot can contain. A mark
 * being deleted stays absent until the snapshot agrees. Entries the
 * snapshot has caught up with, or that have run out, are dropped.
 */
function seedFromServer(
  server: ReaderMark[],
  local: ReaderMark[],
  expected: Map<string, Expected>,
  now: number,
): ReaderMark[] {
  if (expected.size === 0 && !local.some((m) => m.id.startsWith('draft-'))) return server
  const here = new Map(local.map((m) => [m.id, m]))
  const out: ReaderMark[] = []
  const inServer = new Set<string>()
  for (const row of server) {
    inServer.add(row.id)
    const e = expected.get(row.id)
    if (!e) {
      out.push(row)
      continue
    }
    const caughtUp =
      e.expect !== 'deleted' && (Object.keys(e.expect) as (keyof ReaderMark)[]).every((k) => same(row[k], (e.expect as ReaderMark)[k]))
    if (caughtUp || now >= e.until) {
      expected.delete(row.id)
      out.push(row)
    } else if (e.expect !== 'deleted' && here.has(row.id)) {
      out.push(here.get(row.id)!)
    }
  }
  // Rows the snapshot does not have: a delete it has caught up with, or a
  // mark (or draft) newer than it.
  for (const [id, e] of [...expected]) {
    if (inServer.has(id)) continue
    if (e.expect === 'deleted' || now >= e.until) expected.delete(id)
    else if (here.has(id)) out.push(here.get(id)!)
  }
  for (const m of local) if (m.id.startsWith('draft-') && !inServer.has(m.id)) out.push(m)
  return out
}
