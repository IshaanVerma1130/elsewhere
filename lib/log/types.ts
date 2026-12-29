export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Ordered for threshold comparison: LEVELS.indexOf(a) >= LEVELS.indexOf(min). */
export const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

export type LogEvent = {
  level: LogLevel
  /** Stable dotted name. This is the contract you grep — never reword it. */
  event: string
  /** Human sentence. Free to reword; never parsed. */
  msg?: string
  requestId?: string
  userId?: string
  bookId?: string
  chunkIndex?: number
  durationMs?: number
  err?: { name: string; message: string; stack?: string }
  [key: string]: unknown
}

export interface LogSink {
  /** Must not throw. The logger disables a sink that does. */
  write(event: LogEvent): void
  name: string
}

export interface Logger {
  log(event: LogEvent): void
  child(bindings: Partial<LogEvent>): Logger
}
