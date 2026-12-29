import type { MouseEvent } from 'react'
import { StickyNote } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { notePreview } from '@/lib/reader/note-preview'

/**
 * The glyph at the end of a noted mark, which opens the note.
 *
 * It holds NO text - an icon, and the note's preview as its accessible name.
 * It sits inside a piece, and the piece's characters are counted through its
 * text nodes (chunkRange, rangesFromSelection, chunkOffsetAt): any text here
 * would shift every offset after it and put a selection over it into the
 * database.
 *
 * The click is stopped where it stands, so it neither seeks the book (the
 * piece's click-to-listen) nor opens the mark's popover (useMarks listens on
 * the document).
 */
export function NoteAnchor({
  markId,
  note,
  onOpen,
}: {
  markId: string
  note: string
  onOpen: (markId: string) => void
}) {
  const t = useTranslations('reader')
  return (
    <button
      type="button"
      data-note-anchor=""
      data-mark-id={markId}
      aria-label={t('noteAnchor.label', { preview: notePreview(note) })}
      onClick={(e: MouseEvent) => {
        e.stopPropagation()
        onOpen(markId)
      }}
      // useMarks opens the selection popover on ANY mouseup in the page while
      // text is selected, so releasing over the glyph must not reach it.
      onMouseUp={(e: MouseEvent) => e.stopPropagation()}
      // 20px of glyph in a 24px target: the ::before is the extra 2px a side
      // that WCAG 2.5.8 asks for, without making the line any taller.
      className="relative ml-0.5 inline-grid h-5 w-5 cursor-pointer select-none place-items-center align-baseline text-ink-faint transition-colors duration-200 before:absolute before:-inset-0.5 before:content-[''] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
    >
      <StickyNote aria-hidden className="h-3.5 w-3.5" />
    </button>
  )
}
