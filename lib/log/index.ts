import { createLogger } from './logger'
import { createStdoutSink } from './sinks/stdout'
import { createFileSink } from './sinks/file'
import { createFunnelSink } from './sinks/funnel'
import { LEVELS, type Logger, type LogLevel, type LogSink } from './types'

type Env = Record<string, string | undefined>

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * Where log files go when nothing says otherwise.
 *
 * Only in development, because stdout scrolls away and by the time anyone
 * asks "what happened" the evidence is gone. Production keeps the opt-in
 * (the compose file sets LOG_DIR to a volume), because Vercel's filesystem
 * is ephemeral and writing there is pure waste.
 */
const DEV_LOG_DIR = './logs'

/** The directory the file sink writes to and the log reader reads from; null when file logging is off. */
export function logDir(env: Env): string | null {
  // `||` not `??`: LOG_DIR= in a .env file yields '', which would resolve to
  // the working directory and scatter log files through the repo.
  if (env.LOG_DIR) return env.LOG_DIR
  // An explicit LOG_DIR='' is a deliberate "off", and is respected.
  if (env.LOG_DIR === '') return null
  return env.NODE_ENV === 'production' ? null : DEV_LOG_DIR
}

/**
 * stdout is unconditional: it costs nothing and every host we target
 * captures it. The file sink is the durable record, and what the /logs page
 * and GET /api/logs read. There is deliberately no in-memory copy: module
 * state is per bundle in Next, so a ring written by route handlers is not the
 * one a page reads.
 *
 * The funnel sink is on everywhere except tests and an explicit
 * FUNNEL_SINK=off. Tests write real log events through real routes, and
 * without this every one of them would insert funnel rows into the shared
 * test database; the sink's own test constructs it directly instead.
 */
export function selectSinks(env: Env): LogSink[] {
  const sinks: LogSink[] = [createStdoutSink()]
  if (env.NODE_ENV !== 'test' && env.FUNNEL_SINK !== 'off') sinks.push(createFunnelSink())
  const dir = logDir(env)
  if (dir) {
    sinks.push(
      createFileSink({
        dir,
        maxBytes: num(env.LOG_FILE_MAX_BYTES, 10 * 1024 * 1024),
        maxFiles: num(env.LOG_FILE_MAX_FILES, 5),
      }),
    )
  }
  return sinks
}

let cached: Logger | null = null

export function getLogger(): Logger {
  if (cached) return cached
  const raw = process.env.LOG_LEVEL as LogLevel | undefined
  // 'debug' in development, so the per-segment detail that makes a stuck run
  // distinguishable from a slow one is actually written down. 'info' in
  // production, where the volume rule is costed against it.
  const fallback: LogLevel = process.env.NODE_ENV === 'production' ? 'info' : 'debug'
  const minLevel = raw && LEVELS.includes(raw) ? raw : fallback
  cached = createLogger({ sinks: selectSinks(process.env), minLevel })
  return cached
}

/** Tests only: clears the memoized logger so env changes take effect. */
export function __resetLoggerForTests(): void {
  cached = null
}

export type { LogEvent, LogLevel, Logger } from './types'
