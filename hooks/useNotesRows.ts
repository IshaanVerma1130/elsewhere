'use client'

import { useMemo } from 'react'
import { useMarksStore } from '@/stores/marksStore'
import { marksIndex, type MarkRow } from '@/lib/reader/marks-index'
import type { ChapterStart } from '@/lib/reader/chapter-position'

/**
 * The book's highlights and notes, one row per selection, in reading order.
 *
 * The one place "notes" is computed: the Notes sheet lists these, and the
 * Studio's Export offers them as a PDF. Two copies of the computation would
 * eventually disagree - the sheet counting six while Export says "No notes
 * yet" is worse than either being wrong on its own.
 */
export function useNotesRows(starts: ChapterStart[]): MarkRow[] {
  const marks = useMarksStore((s) => s.marks)
  const chunks = useMarksStore((s) => s.chunks)
  return useMemo(() => marksIndex(marks, chunks, starts), [marks, chunks, starts])
}
