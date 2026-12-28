import type { LogEvent, LogSink } from '../types'
import { redact } from '../redact'

/**
 * One JSON object per line. Vercel captures stdout automatically and
 * journalctl/docker logs capture it on the Pi, so this sink needs no
 * configuration anywhere and is always on.
 *
 * The writer is injectable so tests do not have to intercept process.stdout.
 */
export function createStdoutSink(
  write: (line: string) => void = (l) => process.stdout.write(l),
): LogSink {
  return {
    name: 'stdout',
    write(event: LogEvent) {
      try {
        // `ts` is placed after the spread to ensure the sink's timestamp is authoritative.
        // If the event carries its own `ts`, this placement overwrites it.
        write(JSON.stringify({ ...redact(event), ts: new Date().toISOString() }) + '\n')
      } catch {
        // Unserializable payload (a BigInt, a getter that throws). Losing
        // the line is acceptable; throwing from the logger is not.
      }
    },
  }
}
