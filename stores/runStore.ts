import { create } from 'zustand'

/**
 * The generation run, as everything outside it sees it.
 *
 * One writer: lib/synthesis/run-controller.ts, which owns the run itself
 * (the AbortController, the wake lock, the heartbeat). Everything else -
 * the book page's panel, the running head, the generation dock, the
 * library's cards, sign-out - only reads. Because the numbers are pushed
 * from the one place the run lives, there is no second copy to drift.
 *
 * The run is module-scoped, not owned by a component, so it outlives the
 * page that started it; this store is how a page that mounts later (the
 * Library, another book, the same book again) learns that it is going.
 */
export type RunPhase =
  /** Nothing is running. The fields below describe the last run, if any. */
  | 'idle'
  /** Loading the voice model, before any passage is attempted. */
  | 'preparing'
  | 'generating'

export type RunState = {
  bookId: string | null
  title: string | null
  voiceId: string | null
  /** Passages of the book with audio, as the run counts them - never below what it started from. */
  ready: number
  /** Passages in the whole book, chapter runs included. */
  total: number
  /** Passages this run has actually made - not those it skipped as already there. Its pace is measured on these. */
  made: number
  phase: RunPhase
  /** The voice model download, 0-1, while preparing; null otherwise. */
  modelProgress: number | null
  /** Why the last run ended early (quota, a stall, a refusal), or null. */
  error: string | null
}

export const IDLE_RUN: RunState = {
  bookId: null,
  title: null,
  voiceId: null,
  ready: 0,
  total: 0,
  made: 0,
  phase: 'idle',
  modelProgress: null,
  error: null,
}

export const useRunStore = create<RunState>(() => IDLE_RUN)

export const runIsActive = (s: Pick<RunState, 'phase'>): boolean => s.phase !== 'idle'
