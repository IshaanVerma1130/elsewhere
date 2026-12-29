'use client'

import { useEffect } from 'react'
import { chapterAtLine } from '@/lib/reader/chapter-position'
import { CHAPTER_LANDING_PX, readingArea } from '@/lib/reader/glide'
import { useReaderStore } from '@/stores/readerStore'
import { useReaderView } from '@/stores/readerViewStore'

/**
 * Keeps readerStore.viewChapterId on the chapter at the top of the text,
 * for the running head and the contents list.
 *
 * Read on scroll and resize, once a frame. Each chapter section's top is a
 * rect read, and only a change of chapter is set as state, so scrolling
 * within a chapter re-renders nothing.
 */
export function useViewedChapter() {
  const setViewChapterId = useReaderStore((s) => s.setViewChapterId)

  useEffect(() => {
    let frame: number | null = null
    const measure = () => {
      frame = null
      // In Pages the chapter showing is the one laid out, whatever its top.
      const position = useReaderView.getState().position
      if (useReaderView.getState().pages && position) {
        if (position.chapterId !== useReaderStore.getState().viewChapterId) setViewChapterId(position.chapterId)
        return
      }
      const sections = document.querySelectorAll<HTMLElement>('section[data-chapter-id]')
      if (sections.length === 0) return
      // Near the top of the text, as a printed running head names the
      // chapter at the top of the page - and exactly where a chapter jump
      // lands, so the chapter jumped to is the one named.
      const id = chapterAtLine(
        Array.from(sections, (el) => ({ chapterId: el.dataset.chapterId!, top: el.getBoundingClientRect().top })),
        readingArea().top + CHAPTER_LANDING_PX + 1,
      )
      if (id !== useReaderStore.getState().viewChapterId) setViewChapterId(id)
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure)
    }
    measure()
    const unsubscribe = useReaderView.subscribe((now, before) => {
      if (now.position !== before.position || now.pages !== before.pages) schedule()
    })
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      unsubscribe()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
      // The store outlives the page; the next book must not open on this
      // book's chapter id.
      setViewChapterId(null)
    }
  }, [setViewChapterId])
}
