'use client'

import { useLayoutEffect } from 'react'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderView } from '@/stores/readerViewStore'
import { useViewedBook } from '@/components/player/ViewedBook'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { firstVisiblePoint } from '@/lib/reader/visible-chunk'
import { setReadingPlace, wordTarget } from '@/lib/reader/reading-place'
import { glideToElement, glideToRange } from '@/lib/reader/glide'

/** How long the page must rest before where it rests is kept. */
const SETTLE_MS = 1200

/**
 * Keeps the reader's place as they read, so the book opens where they left
 * off - by eye as much as by ear, in Scroll or in Pages.
 *
 * The place is the passage at the top of the page, saved once the page has
 * been still for a moment. Only after the reader has done something: the
 * page opens, lays out and glides to the saved place on its own, and
 * counting those scrolls would save the top of the book over it.
 *
 * The place is the first word under the top line, not the passage it is
 * in: a passage is 150 to 250 words, and opening at its start could land a
 * page behind. A word is a place in the text, so Scroll, a single page and
 * a spread each find it again at any width or size.
 *
 * Coming back to the tab asks the server where the book was left, so a
 * place kept on another device is the one this one opens at.
 *
 * While this book is playing the player keeps its own place - the second it
 * is up to, not the passage at the top - so this stays out of its way. When
 * the book is paused in the transport, the transport moves with the reader,
 * so Play and the next open agree on where they are.
 */
export function useKeepReadingPlace(starts: ChapterStart[]) {
  const viewed = useViewedBook()
  const bookId = viewed?.bookId
  const idle = viewed?.idle
  const savedWord = viewed?.savedWord ?? null

  // A layout effect so that leaving the book can still read the page: by
  // the time a passive cleanup runs, the page is out of the document.
  useLayoutEffect(() => {
    if (!bookId) return
    let armed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let kept: string | null = null
    // The place the server holds as far as this tab knows, to tell a save
    // from another device apart from its own.
    let known = idle ? `${idle.chunkIndex}:${savedWord}:${idle.offsetMs}` : null

    const save = (leaving: boolean) => {
      timer = null
      const player = usePlayerStore.getState()
      const carried = player.book?.bookId === bookId
      if (carried && player.isPlaying) return
      const point = firstVisiblePoint()
      if (point === null) return
      const { chunkIndex, start } = point
      const at = `${chunkIndex}:${start}`
      if (at === kept) return
      kept = at
      known = `${chunkIndex}:${start}:0`
      if (carried) player.setPosition(chunkIndex, 0)
      // After setPosition, which moves the transport and so forgets any word.
      setReadingPlace(bookId, chunkIndex, start)
      const body = JSON.stringify({
        chunkIndex,
        offsetMs: 0,
        charOffset: start,
        chapterTitle: chapterAt(starts, chunkIndex)?.title ?? null,
      })
      const url = `/api/books/${bookId}/position`
      if (leaving && navigator.sendBeacon) navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))
      else void fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {})
    }

    const moved = () => {
      if (!armed) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => save(false), SETTLE_MS)
    }
    const arm = () => {
      armed = true
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden' && timer) {
        clearTimeout(timer)
        save(true)
      }
    }
    let gone = false
    // Takes the page to a place the server holds: it may belong to a chapter
    // this tab has not loaded, which arrives once the transport moves, so it
    // keeps trying until the words are on the page or the reader takes over.
    const land = (chunkIndex: number, charOffset: number | null, tries = 0) => {
      if (gone || armed) return
      const target = wordTarget(chunkIndex, charOffset ?? 0)
      if (target) {
        if (target instanceof Range) glideToRange(target)
        else glideToElement(target)
      } else if (tries < 40) {
        setTimeout(() => land(chunkIndex, charOffset, tries + 1), 200)
      }
    }
    let pulling = false
    const pull = () => {
      if (document.visibilityState !== 'visible' || timer || pulling) return
      const player = usePlayerStore.getState()
      if (player.book?.bookId === bookId && player.isPlaying) return
      pulling = true
      void fetch(`/api/books/${bookId}/position`)
        .then((r) => (r.ok ? r.json() : null))
        .then((p: { chunkIndex: number; offsetMs: number; charOffset: number | null } | null) => {
          if (gone || !p || timer) return
          const now = usePlayerStore.getState()
          if (now.book?.bookId === bookId && now.isPlaying) return
          const sig = `${p.chunkIndex}:${p.charOffset}:${p.offsetMs}`
          if (sig === known) return
          known = sig
          kept = p.charOffset === null ? null : `${p.chunkIndex}:${p.charOffset}`
          if (now.book?.bookId === bookId) now.setPosition(p.chunkIndex, p.offsetMs)
          setReadingPlace(bookId, p.chunkIndex, p.charOffset)
          // The click that brought this tab forward counted as reading. Left
          // armed, the page moving to the pulled place would be saved back as
          // wherever this tab happened to be - the old place, over the new.
          armed = false
          land(p.chunkIndex, p.charOffset)
        })
        .catch(() => {})
        .finally(() => {
          pulling = false
        })
    }

    const gestures = ['pointerdown', 'wheel', 'touchmove', 'keydown'] as const
    for (const g of gestures) window.addEventListener(g, arm, { passive: true, capture: true })
    window.addEventListener('scroll', moved, { passive: true })
    document.addEventListener('visibilitychange', hidden)
    document.addEventListener('visibilitychange', pull)
    window.addEventListener('focus', pull)
    const unsubscribe = useReaderView.subscribe((now, before) => {
      if (now.position !== before.position) moved()
    })
    return () => {
      for (const g of gestures) window.removeEventListener(g, arm, { capture: true })
      window.removeEventListener('scroll', moved)
      document.removeEventListener('visibilitychange', hidden)
      document.removeEventListener('visibilitychange', pull)
      window.removeEventListener('focus', pull)
      unsubscribe()
      gone = true
      // Leaving inside the settle window would lose the last page turned.
      if (timer) {
        clearTimeout(timer)
        save(true)
      }
    }
    // Once per book: the place the server held on arrival seeds `known`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, starts])
}
