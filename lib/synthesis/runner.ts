export type RunnerEvent =
  /**
   * `done` counts every passage walked, including ones that already had
   * audio; `made` only the ones this run actually made. The difference is
   * what a continued run skips.
   */
  | { type: 'progress'; done: number; total: number; made: number }
  /**
   * The run parked because something ran out and will not clear by trying
   * the next chunk. `reason` says WHICH thing: an exhausted API quota is
   * waited out, a full disk is not, and telling a reader with no space left
   * to come back tomorrow sends them somewhere that cannot help.
   */
  | { type: 'quota'; reason?: 'api' | 'storage' }
  | { type: 'error'; message: string }
  | { type: 'stalled'; failures: number }
  | { type: 'aborted' }
  | { type: 'done' }
  /**
   * The run never started at all - distinct from 'error', which counts
   * segments that were attempted and failed. R6: before a run, the browser
   * runner ensures the book has a device home; a cloud book with no live
   * reservation for this device stops here rather than synthesizing audio
   * nothing will accept.
   *
   * 'wrong-device' and 'reservation-elsewhere' (G, residual review) are
   * deliberately distinct, though both mean "another browser has this":
   * 'wrong-device' is the book's DEVICE HOME being another browser, which
   * "Generate it here instead" (I5) can fix by claiming it;
   * 'reservation-elsewhere' is a CLOUD book whose live reservation belongs
   * to a different device - resetting the home would do nothing for that
   * (the book isn't device-home at all), so the panel offers no button for
   * it, only "try again once it finishes".
   */
  | {
      type: 'blocked'
      /**
       * 'moving' (Part 4 I1): a moveToDevice download is in progress for
       * this book on THIS browser - the run must not start while it holds
       * that marker, since the download is about to verify exactly what
       * this device holds and a run writing new passages mid-check would
       * race it.
       */
      reason: 'no-reservation' | 'wrong-device' | 'reservation-elsewhere' | 'no-home' | 'moving'
    }
