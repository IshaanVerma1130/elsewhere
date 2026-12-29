import { describe, expect, it } from 'vitest'
import { exportAvailability } from '../availability'

describe('exportAvailability', () => {
  it('offers the MP3 only with audio, notes only with a mark, and Both only with both', () => {
    const none = exportAvailability({ hasAudio: false, notes: 0 })
    expect(none.mp3).toEqual({ available: false, reason: 'Generate audio first' })
    expect(none.notes).toEqual({ available: false, reason: 'No notes yet' })
    expect(none.both.available).toBe(false)

    const audioOnly = exportAvailability({ hasAudio: true, notes: 0 })
    expect(audioOnly.mp3.available).toBe(true)
    expect(audioOnly.both).toEqual({ available: false, reason: 'No notes yet' })

    const notesOnly = exportAvailability({ hasAudio: false, notes: 3 })
    expect(notesOnly.notes.available).toBe(true)
    expect(notesOnly.both).toEqual({ available: false, reason: 'Generate audio first' })

    expect(exportAvailability({ hasAudio: true, notes: 1 }).both).toEqual({ available: true, reason: null })
  })
})
