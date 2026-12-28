'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReaderBlock, ReaderChapter, ReaderChunk } from '@/components/reader/ReaderPane'
import type { ChapterContent } from '@/lib/reader/chapter-content'
import { chapterWindow } from '@/lib/reader/lazy-chapters'

/** How long to wait before asking again for chapters that did not arrive. */
const RETRY_MS = 3000

/**
 * Fills in the chapters the book page held back (lib/reader/lazy-chapters.ts)
 * as the reader, or the narration, comes within reach of them.
 *
 * A chapter the page did not hold arrives with `pendingChars` and no text;
 * this fetches its content and returns the same lists with it in place.
 * Without a book to ask about (the sample, a test) nothing is pending and
 * the lists come back untouched.
 */
export function useLazyChapters({
  bookId,
  chapters,
  chunks,
  blocksByChapter,
  centers,
}: {
  bookId: string | undefined
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  blocksByChapter: Map<string, ReaderBlock[]> | undefined
  /** The chapters the reader is at: on screen, and under the narration. */
  centers: (string | null | undefined)[]
}) {
  const [arrived, setArrived] = useState<Map<string, ChapterContent>>(() => new Map())
  // Asked for and not yet failed, so a chapter is requested once.
  const asked = useRef(new Set<string>())
  const mounted = useRef(true)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const key = centers.join('|')
  useEffect(() => {
    if (!bookId) return
    const pending = new Set(chapters.filter((c) => c.pendingChars !== undefined).map((c) => c.id))
    if (pending.size === 0) return
    const wanted = [...chapterWindow(chapters.map((c) => c.id), key.split('|'))].filter(
      (id) => pending.has(id) && !asked.current.has(id),
    )
    if (wanted.length === 0) return
    for (const id of wanted) asked.current.add(id)
    fetch(`/api/books/${bookId}/chapter-content?ids=${wanted.join(',')}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ chapters: ChapterContent[] }>) : Promise.reject(new Error(String(res.status)))))
      .then((body) => {
        if (!mounted.current) return
        setArrived((before) => {
          const next = new Map(before)
          for (const content of body.chapters) next.set(content.chapter.id, content)
          return next
        })
      })
      .catch(() => {
        for (const id of wanted) asked.current.delete(id)
        window.setTimeout(() => {
          if (mounted.current) setRetry((n) => n + 1)
        }, RETRY_MS)
      })
  }, [bookId, chapters, key, retry])

  return useMemo(() => {
    if (arrived.size === 0) return { chapters, chunks, blocksByChapter }
    const blocks = new Map(blocksByChapter)
    const more: ReaderChunk[] = []
    for (const { chapter, chunks: own, blocks: mine } of arrived.values()) {
      blocks.set(chapter.id, mine)
      more.push(...own)
    }
    return {
      chapters: chapters.map((c) => arrived.get(c.id)?.chapter ?? c),
      chunks: [...chunks, ...more].sort((a, b) => a.index - b.index),
      blocksByChapter: blocks,
    }
  }, [arrived, chapters, chunks, blocksByChapter])
}
