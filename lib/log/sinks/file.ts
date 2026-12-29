import { appendFileSync, mkdirSync, renameSync, statSync, existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { LogEvent, LogSink } from '../types'
import { redact } from '../redact'

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_FILES = 5

/**
 * The durability leg: stdout does not survive a restart on the Pi.
 *
 * Synchronous appends are deliberate. An async queue would need flushing on
 * exit to avoid losing the last events before a crash — which is precisely
 * the window that matters most — and at this volume (~3,400 events for a
 * whole book cycle) the cost is irrelevant.
 *
 * Every operation is wrapped: a full disk or a read-only mount must degrade
 * to "no file logging" rather than break the request that emitted the event.
 */
export function createFileSink(opts: {
  dir: string
  maxBytes?: number
  maxFiles?: number
}): LogSink {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES
  const file = join(opts.dir, 'app.log')
  let broken = false

  try {
    mkdirSync(opts.dir, { recursive: true })
  } catch {
    broken = true
  }

  function rotate() {
    // Drop the oldest, then shift each survivor up one. Bounded by maxFiles,
    // so total disk use can never exceed maxBytes * maxFiles.
    const oldest = `${file}.${maxFiles - 1}`
    if (existsSync(oldest)) unlinkSync(oldest)
    for (let i = maxFiles - 2; i >= 1; i -= 1) {
      const from = `${file}.${i}`
      if (existsSync(from)) renameSync(from, `${file}.${i + 1}`)
    }
    if (existsSync(file)) renameSync(file, `${file}.1`)
  }

  return {
    name: 'file',
    write(event: LogEvent) {
      if (broken) return
      try {
        // `ts` is placed after the spread, matching the stdout/ring sinks, so
        // the sink's write time is authoritative and a caller-supplied `ts`
        // on the event cannot overwrite it. This ordering is deliberate.
        const line = JSON.stringify({ ...redact(event), ts: new Date().toISOString() }) + '\n'
        if (existsSync(file) && statSync(file).size + line.length > maxBytes) rotate()
        appendFileSync(file, line)
      } catch {
        // One failure is transient (a race with rotation); repeated failure
        // means the destination is unusable, so stop trying rather than
        // paying a syscall per event forever.
        broken = true
      }
    },
  }
}
