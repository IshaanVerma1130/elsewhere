import type { Timeline } from '@/lib/player/timeline'

export type ChapterAudio = 'none' | 'partial' | 'ready'

/** How much of one chapter this browser can play, in passages. */
export type ChapterVoicing = { state: ChapterAudio; done: number; total: number }

/**
 * What this browser can play of each chapter.
 *
 * From the local timeline, never the server: audio lives in the browser
 * that made it. A chapter is ready only when every narrated passage in it
 * is generated - one failed passage makes it partial. A chapter with no
 * narrated passages is absent, and shows nothing.
 */
export function chapterVoicing(timeline: Timeline, chapterIds: string[]): Map<string, ChapterVoicing> {
  const out = new Map<string, ChapterVoicing>()
  for (const id of chapterIds) {
    const slots = timeline.slots.filter((s) => s.chapterId === id)
    if (slots.length === 0) continue
    const done = slots.filter((s) => s.generated).length
    const state = done === 0 ? 'none' : done === slots.length ? 'ready' : 'partial'
    out.set(id, { state, done, total: slots.length })
  }
  return out
}

/** The same, reduced to its three states. */
export function chapterAudio(timeline: Timeline, chapterIds: string[]): Map<string, ChapterAudio> {
  const out = new Map<string, ChapterAudio>()
  for (const [id, v] of chapterVoicing(timeline, chapterIds)) out.set(id, v.state)
  return out
}

/** Minutes, or hours and minutes. Seconds are noise here. */
export function formatMinutes(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`
}

/**
 * The panel's one line: "Letter 1 – Letter 3 voiced · 42 min ready to play".
 *
 * Minutes sum every GENERATED slot - an ungenerated slot carries an
 * estimated duration, and an estimate printed as fact is a lie. Null when
 * nothing is voiced yet; the panel's own count already says that.
 */
export function voicedSummary(
  starts: { chapterId: string; title: string }[],
  timeline: Timeline,
): { label: string; readyMs: number } | null {
  const audio = chapterAudio(timeline, starts.map((s) => s.chapterId))
  const ready = starts.map((s, i) => ({ ...s, i })).filter((s) => audio.get(s.chapterId) === 'ready')
  if (ready.length === 0) return null

  const consecutive = ready.every((s, n) => n === 0 || s.i === ready[n - 1].i + 1)
  // Which chapters, in words a reader would use: "Preface to 2. Psychology
  // Is the Key". The old "Preface – 2. Psychology Is the Key voiced" read
  // as a chapter title with a stray verb on the end.
  const label =
    ready.length === 1
      ? ready[0].title
      : consecutive
        ? `${ready[0].title} to ${ready[ready.length - 1].title}`
        : `${ready.length} chapters`

  const readyMs = timeline.slots.filter((s) => s.generated).reduce((sum, s) => sum + s.durationMs, 0)
  return { label, readyMs }
}
