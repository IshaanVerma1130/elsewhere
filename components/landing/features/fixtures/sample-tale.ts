/**
 * The sample book as the export demo needs it: title, author, its two
 * chapters, and its narration chunk by chunk.
 *
 * The numbers are the sample's real ones, copied from `entries`
 * (chapterId c0/c1, durationMs) in public/sample/sample.json: the second
 * chapter starts at 2:01 of 10:10. Keep the two in step.
 */
export const SAMPLE_TITLE = 'Two Fairy Tales'
export const SAMPLE_AUTHOR = 'Hans Christian Andersen'
export const SAMPLE_CHAPTER_TITLES = ['The Real Princess', "The Emperor's New Clothes"] as const

/** Each chunk's chapter (an index into SAMPLE_CHAPTER_TITLES) and its length in ms. */
export const SAMPLE_CHUNKS: readonly (readonly [chapter: number, ms: number])[] = [
  [0, 1104], [0, 61296], [0, 47304], [0, 11688],
  [1, 1320], [1, 54288], [1, 54936], [1, 53712], [1, 59400], [1, 51192], [1, 57480], [1, 55320], [1, 49008], [1, 52032],
]
