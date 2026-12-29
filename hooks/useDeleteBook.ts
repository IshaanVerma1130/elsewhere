'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { deleteBookEverywhere } from '@/lib/library/delete-book'

export type DeletePhase =
  | { kind: 'idle' }
  | { kind: 'confirming' }
  | { kind: 'deleting' }
  | { kind: 'failed'; message: string }

/**
 * Deleting a book, without an opinion about how it looks.
 *
 * Extracted because the same act is offered in two places - on the book page
 * and on its card in the library - and the parts that are easy to get wrong
 * are the parts that are not visual (deleteBookEverywhere): clearing the audio this browser holds,
 * doing that only after the server has agreed, not firing twice, and going
 * somewhere sensible afterwards. Two copies of that would eventually be two
 * different behaviours.
 */
export function useDeleteBook(
  bookId: string,
  { onDeleted }: { onDeleted?: () => void } = {},
): {
  phase: DeletePhase
  confirm: () => void
  cancel: () => void
  destroy: () => void
} {
  const router = useRouter()
  const [phase, setPhase] = useState<DeletePhase>({ kind: 'idle' })

  const destroy = useCallback(async () => {
    // Guarded rather than merely disabled: a double press lands before React
    // has re-rendered the disabled attribute.
    if (phase.kind === 'deleting') return
    setPhase({ kind: 'deleting' })
    const outcome = await deleteBookEverywhere(bookId)
    if (!outcome.ok) {
      setPhase({ kind: 'failed', message: outcome.message })
      return
    }
    if (onDeleted) onDeleted()
    else router.push('/library')
  }, [bookId, phase.kind, router, onDeleted])

  return {
    phase,
    confirm: useCallback(() => setPhase({ kind: 'confirming' }), []),
    cancel: useCallback(() => setPhase({ kind: 'idle' }), []),
    destroy: useCallback(() => void destroy(), [destroy]),
  }
}
