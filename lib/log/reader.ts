import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogEvent } from './types'
import { matches, type LogQuery } from './query'

const BLOCK = 64 * 1024
/** Rotated files to look through. The file sink's own default keeps five. */
const MAX_FILES = 20
const NEWLINE = 0x0a

export type LogPage = {
  /** In `query.order`; newest first by default. */
  events: LogEvent[]
  /** True when the limit was hit, so older matches may exist. */
  hasMore: boolean
  /** The `until` that fetches the next, older page. Null when there is none. */
  nextUntil: string | null
}

/**
 * Yields a file's lines newest-first, reading backwards in blocks so a
 * request for the last hour never reads the other ten megabytes.
 *
 * Works on bytes and decodes only whole lines: a block boundary can fall in
 * the middle of a multi-byte character, and decoding the block would corrupt
 * it. A file rotated away mid-read just ends the iteration.
 */
async function* linesBackwards(path: string): AsyncGenerator<string> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return
  }
  try {
    let end = (await stat(path)).size
    let carry = Buffer.alloc(0)
    while (end > 0) {
      const start = Math.max(0, end - BLOCK)
      const chunk = Buffer.alloc(end - start)
      await handle.read(chunk, 0, chunk.length, start)
      end = start
      let buf = Buffer.concat([chunk, carry])
      let nl = buf.lastIndexOf(NEWLINE)
      while (nl !== -1) {
        const line = buf.subarray(nl + 1).toString('utf8')
        if (line) yield line
        buf = buf.subarray(0, nl)
        nl = buf.lastIndexOf(NEWLINE)
      }
      carry = buf
    }
    if (carry.length > 0) yield carry.toString('utf8')
  } finally {
    await handle.close()
  }
}

/**
 * Reads matching events out of the file sink's `app.log` and its rotated
 * copies, newest first.
 *
 * The files are append-only and in time order, so the scan stops the moment
 * it passes `since`: nothing earlier can match. Lines that are not JSON (a
 * torn write at a crash) are skipped rather than failing the read.
 */
export async function readLogs(dir: string, q: LogQuery): Promise<LogPage> {
  const found: { event: LogEvent; ts: number }[] = []
  let hasMore = false

  scan: for (let i = 0; i < MAX_FILES; i += 1) {
    const path = join(dir, i === 0 ? 'app.log' : `app.log.${i}`)
    for await (const line of linesBackwards(path)) {
      let event: LogEvent
      try {
        event = JSON.parse(line) as LogEvent
      } catch {
        continue
      }
      const ts = Date.parse(String(event.ts))
      if (Number.isNaN(ts)) continue
      if (q.until !== null && ts >= q.until) continue
      if (q.since !== null && ts < q.since) break scan
      if (!matches(event, line, q)) continue
      if (found.length === q.limit) {
        hasMore = true
        break scan
      }
      found.push({ event, ts })
    }
  }

  const last = found[found.length - 1]
  const events = found.map((f) => f.event)
  return {
    events: q.order === 'asc' ? events.reverse() : events,
    hasMore,
    nextUntil: hasMore && last ? new Date(last.ts).toISOString() : null,
  }
}
