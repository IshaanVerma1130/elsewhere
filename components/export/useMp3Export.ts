'use client'

import { useCallback, useState } from 'react'
import {
  planExport,
  assembleExport,
  exportFilename,
  type ExportChunk,
  type ExportChapterInput,
  type BytesForChunk,
  type ExportPlan,
} from '@/lib/audio/export'
import type { ExportMeta } from '@/lib/audio/export'
import { clientLog } from '@/lib/log/client'

export type ExportSource = {
  /** Resolves the chunks and byte lookup as the server knows them right now, or null for "no better answer". */
  fresh: () => Promise<{ chunks: ExportChunk[]; bytesForChunk: BytesForChunk } | null>
}

export type Mp3ExportPhase =
  | { kind: 'idle' }
  | { kind: 'collecting'; done: number; total: number }
  | { kind: 'confirm'; plan: ExportPlan; blobs: Map<string, Blob> }
  | { kind: 'failed'; reason: 'noAudio' | 'failed' }

/**
 * The M4B export's whole life - collect every passage, plan the chapter
 * markers, ask before skipping what is missing, assemble and save - with
 * no markup, so the Studio's Export section and ExportButton share one
 * implementation of it.
 *
 * The bytes arrive through an injected `bytesForChunk` rather than being
 * fetched here, because where they live is a per-deployment question: the
 * browser's own store when audio never reaches the server, the audio route
 * when it does. Injecting it also means this is testable without a network
 * or an IndexedDB.
 */
export function useMp3Export({
  meta,
  chunks,
  chapters,
  bytesForChunk,
  fresh,
}: {
  meta: ExportMeta
  chunks: ExportChunk[]
  chapters: ExportChapterInput[]
  bytesForChunk: BytesForChunk
  fresh?: ExportSource['fresh']
}) {
  const [phase, setPhase] = useState<Mp3ExportPhase>({ kind: 'idle' })
  const download = useCallback(
    async (plan: ExportPlan, blobs: Map<string, Blob>) => {
      const blob = await assembleExport({ meta, plan, blobs })
      const url = URL.createObjectURL(blob)
      try {
        const a = document.createElement('a')
        a.href = url
        a.download = exportFilename(meta)
        a.click()
        clientLog({
          level: 'info',
          event: 'export.completed',
          chunks: plan.includedChunkIds.length,
          skipped: plan.skippedChunkIds.length,
          bytes: blob.size,
          durationMs: plan.totalMs,
        })
      } finally {
        // Revoked immediately: the download has already been handed to the
        // browser, and holding the URL open would pin the whole assembled
        // book - up to ~300MB - for the life of the tab.
        URL.revokeObjectURL(url)
      }
      setPhase({ kind: 'idle' })
    },
    [meta],
  )

  const start = useCallback(async () => {
    setPhase({ kind: 'collecting', done: 0, total: chunks.length })
    const blobs = new Map<string, Blob>()
    const sizes = new Map<string, number>()
    try {
      const source = (await fresh?.().catch(() => null)) ?? { chunks, bytesForChunk }
      let done = 0
      for (const c of source.chunks) {
        const blob = await source.bytesForChunk(c.chunkId)
        if (blob) {
          blobs.set(c.chunkId, blob)
          sizes.set(c.chunkId, blob.size)
        }
        done += 1
        setPhase({ kind: 'collecting', done, total: source.chunks.length })
      }
      const plan = planExport({ chunks: source.chunks, chapters, sizes })
      if (plan.includedChunkIds.length === 0) {
        setPhase({ kind: 'failed', reason: 'noAudio' })
        return
      }
      // A partial book is still worth exporting, but silently dropping a
      // tenth of a book would be a lie told by omission.
      if (plan.skippedChunkIds.length > 0) {
        setPhase({ kind: 'confirm', plan, blobs })
        return
      }
      await download(plan, blobs)
    } catch (err) {
      clientLog({
        level: 'error',
        event: 'export.failed',
        err: {
          name: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
        },
      })
      setPhase({ kind: 'failed', reason: 'failed' })
    }
  }, [chunks, chapters, bytesForChunk, fresh, download])

  const confirm = useCallback(() => {
    if (phase.kind === 'confirm') void download(phase.plan, phase.blobs)
  }, [phase, download])
  const cancel = useCallback(() => setPhase({ kind: 'idle' }), [])

  return { phase, start, confirm, cancel }
}
