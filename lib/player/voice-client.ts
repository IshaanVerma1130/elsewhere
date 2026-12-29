import { clientLog } from '@/lib/log/client'

/**
 * Remember which voice this book is being read in.
 *
 * Fire-and-forget: the choice has already taken effect in the page, and a
 * failed write costs the reader a stale count after a reload, not their
 * place in the book. Never let it interrupt playback or a run.
 */
export function rememberVoice(bookId: string, voiceId: string): void {
  void fetch(`/api/books/${bookId}/voice`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ voiceId }),
  })
    .then((res) => {
      if (!res.ok) clientLog({ level: 'warn', event: 'voice.save.failed', status: res.status })
    })
    .catch(() => {
      // Offline, or the tab is going away. Neither is worth a word.
    })
}
