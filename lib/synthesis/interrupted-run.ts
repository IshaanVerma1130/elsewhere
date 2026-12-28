/**
 * A note that a generation run was in flight when the page went away.
 *
 * A full book is roughly four hours of browser-side inference, which is long
 * enough that the tab will sometimes die under it - a crash, a closed lid, a
 * stray reload. Everything already generated is safe (renditions are stored
 * per chunk, and `prepare` reports the finished ones as cached), so resuming
 * costs nothing. What was missing is any way for the next page load to KNOW
 * a run had been interrupted.
 *
 * The marker is written when a run starts and cleared on every ending the
 * code actually reaches - completion, Stop, a quota park, a stalled run. So
 * a surviving marker means precisely one thing: nobody got to the ending.
 */
export type InterruptedRun = {
  /**
   * The voice that was generating.
   *
   * Load-bearing. Resuming under whatever the selector happens to show would
   * generate a second, parallel set of renditions under a different key -
   * doubling the work and leaving the book half in each voice.
   */
  voiceId: string
  startedAt: number
  /** Generated in this browser, where the browser can kill the run; a server run cannot crash with the page. */
  inBrowser?: boolean
  /** Still loading the model, or past it. */
  phase?: 'loading' | 'generating'
  /**
   * The reader had left the page - hidden it, switched apps, closed or
   * reloaded it - when it went away. A page that dies while still in front
   * of the reader, which is what a browser does to a tab that runs out of
   * memory, never gets to set this.
   */
  away?: boolean
}

const key = (bookId: string) => `audiobook:run:${bookId}`

/**
 * Every accessor is wrapped: in a private window, or with site data blocked,
 * localStorage throws rather than returning null. Losing the offer is a
 * degraded experience; throwing here would break page load.
 */
export function markRunStarted(bookId: string, voiceId: string, inBrowser = false): void {
  write(bookId, { voiceId, startedAt: Date.now(), inBrowser, phase: 'loading', away: false })
}

/** The model has loaded and passages are being generated. */
export function markRunGenerating(bookId: string): void {
  update(bookId, { phase: 'generating' })
}

/** The reader left the page, or came back to it, while the run was live. */
export function markRunAway(bookId: string, away: boolean): void {
  update(bookId, { away })
}

/**
 * The run the browser itself ended: in flight, and the reader still on the
 * page. On a phone that is almost always a tab killed for memory - the
 * page reloads with no error and no word of why.
 */
export function crashedRun(run: InterruptedRun | null): InterruptedRun | null {
  return run && run.inBrowser && !run.away ? run : null
}

function write(bookId: string, run: InterruptedRun): void {
  try {
    localStorage.setItem(key(bookId), JSON.stringify(run))
  } catch {
    // No marker, so no resume offer. The run itself is unaffected.
  }
}

function update(bookId: string, patch: Partial<InterruptedRun>): void {
  const run = interruptedRun(bookId)
  if (run) write(bookId, { ...run, ...patch })
}

export function clearRun(bookId: string): void {
  try {
    localStorage.removeItem(key(bookId))
  } catch {
    // Nothing to do: a marker we cannot remove is one we also cannot read.
  }
}

export function interruptedRun(bookId: string): InterruptedRun | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(key(bookId))
  } catch {
    return null
  }
  if (!raw) return null

  try {
    const parsed = JSON.parse(raw) as Partial<InterruptedRun>
    // A marker without a voice cannot be resumed correctly, so it is worth
    // no more than no marker at all.
    if (typeof parsed?.voiceId !== 'string' || parsed.voiceId.length === 0) return null
    return {
      voiceId: parsed.voiceId,
      startedAt: Number(parsed.startedAt) || 0,
      // Markers written before Kokoro left the graphics card said where it
      // ran (`device`) instead; either means the run was in this browser.
      inBrowser: parsed.inBrowser === true || 'device' in (parsed as object),
      ...(parsed.phase === 'loading' || parsed.phase === 'generating' ? { phase: parsed.phase } : {}),
      away: parsed.away === true,
    }
  } catch {
    return null
  }
}
