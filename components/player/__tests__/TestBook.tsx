import type { ReactNode } from 'react'
import { BookSession } from '../ViewedBook'
import type { ManifestEntry } from '@/lib/player/manifest'
import { usePlayerStore } from '@/stores/playerStore'

/** The transport carries this book: a page for it follows the player rather than its saved place. */
export function carryBook(bookId: string, entries: ManifestEntry[] = []) {
  usePlayerStore.setState({
    entries,
    book: {
      bookId, providerId: 'kokoro', title: 'Title', author: null, coverId: null,
      chapterStarts: [], initialVoiceId: 'v', initialPosition: { chunkIndex: 0, offsetMs: 0 }, autoplay: false,
    },
  })
}

/**
 * A page's book, for a test: the entries a component under test should see,
 * with no claim on the transport. Stands in for what app/books/[id]/page.tsx
 * wraps its content in.
 */
export function TestBook({
  initial,
  bookId = 'b1',
  voiceId = 'v',
  children,
}: {
  initial: ManifestEntry[]
  bookId?: string
  voiceId?: string
  children: ReactNode
}) {
  return (
    <BookSession
      bookId={bookId}
      providerId="kokoro"
      title="Title"
      author={null}
      coverId={null}
      chapterStarts={[]}
      entries={initial}
      voiceId={voiceId}
      position={{ chunkIndex: 0, offsetMs: 0 }}
      adopt={false}
    >
      {children}
    </BookSession>
  )
}
