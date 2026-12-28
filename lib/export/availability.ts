export type ExportOption = 'mp3' | 'notes' | 'both'

export type ExportAvailability = Record<ExportOption, { available: boolean; reason: string | null }>

/**
 * What can be exported right now, and in words why not - an option the
 * reader cannot use says what it is waiting for rather than sitting greyed
 * out with no explanation. The MP3 needs audio, Notes needs a mark, and
 * Both needs both.
 */
export function exportAvailability({ hasAudio, notes }: { hasAudio: boolean; notes: number }): ExportAvailability {
  const audioReason = hasAudio ? null : 'Generate audio first'
  const notesReason = notes > 0 ? null : 'No notes yet'
  return {
    mp3: { available: hasAudio, reason: audioReason },
    notes: { available: notes > 0, reason: notesReason },
    both: { available: hasAudio && notes > 0, reason: audioReason ?? notesReason },
  }
}
