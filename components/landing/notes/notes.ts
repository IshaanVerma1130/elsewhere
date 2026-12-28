export type NoteId = 'free' | 'comics' | 'voices' | 'making' | 'drm' | 'compare'

export interface Note {
  id: NoteId
}

/*
 * The landing's footnotes, in order. A note's number is its 1-based index
 * here, so reordering this array renumbers every reference and the Notes
 * block together. Their words are in messages/en/landing.json under
 * `notes.<id>`. Limits quoted in "free" mirror the defaults in lib/limits.ts.
 */
export const NOTES: readonly Note[] = [
  { id: 'free' },
  { id: 'comics' },
  { id: 'voices' },
  { id: 'making' },
  { id: 'drm' },
  { id: 'compare' },
]

/** The 1-based number shown for a note. */
export function noteNumber(id: NoteId): number {
  return NOTES.findIndex((n) => n.id === id) + 1
}
