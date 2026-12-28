import { LEVELS, type LogEvent, type LogLevel, type Logger, type LogSink } from './types'

/**
 * Composes sinks behind one `log()` that cannot throw.
 *
 * That guarantee is the reason this exists rather than calling sinks
 * directly: this runs inside catch blocks during incidents, so a sink
 * failure must never become a second exception on top of the first.
 */
export function createLogger(opts: {
  sinks: LogSink[]
  minLevel?: LogLevel
  bindings?: Partial<LogEvent>
}): Logger {
  const minLevel = opts.minLevel ?? 'info'
  const threshold = LEVELS.indexOf(minLevel)
  const bindings = opts.bindings ?? {}
  // A sink that throws is dropped for the life of the process. Retrying a
  // dead sink costs a syscall per event on a hot path and fixes nothing.
  const disabled = new Set<LogSink>()

  return {
    log(event: LogEvent) {
      if (LEVELS.indexOf(event.level) < threshold) return
      // Bindings first so an explicit field on the event wins.
      const merged = { ...bindings, ...event }
      for (const sink of opts.sinks) {
        if (disabled.has(sink)) continue
        try {
          sink.write(merged)
        } catch {
          disabled.add(sink)
        }
      }
    },
    child(extra: Partial<LogEvent>) {
      // A new logger rather than a mutation, so a request-scoped child
      // cannot bleed its userId into unrelated logging.
      return createLogger({ sinks: opts.sinks, minLevel, bindings: { ...bindings, ...extra } })
    },
  }
}
