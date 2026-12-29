import { LEVELS, type LogEvent, type LogLevel } from './types'

/**
 * What a reader of the log can ask for. One shape for the /logs page and
 * GET /api/logs, so the two cannot disagree about what a filter means.
 */
export type LogQuery = {
  /** Levels to keep. Empty means all. */
  levels: ReadonlySet<LogLevel>
  /** Inclusive lower bound, ms since epoch. */
  since: number | null
  /** EXCLUSIVE upper bound, ms since epoch: this is also the paging cursor. */
  until: number | null
  /** Exact event names, or `prefix*`. Empty means all. */
  events: readonly string[]
  route: string | null
  requestId: string | null
  userId: string | null
  bookId: string | null
  status: number | null
  minDurationMs: number | null
  /** Case-insensitive substring of the raw line. */
  q: string | null
  limit: number
  order: 'desc' | 'asc'
}

export const DEFAULT_LIMIT = 100
export const MAX_LIMIT = 1000

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const

/** `15m`, `2h`, `1d` count back from now; anything else must be an ISO date. */
export function parseTime(raw: string, now: number): number | null {
  const rel = /^(\d+)([smhd])$/.exec(raw.trim())
  if (rel) return now - Number(rel[1]) * UNIT_MS[rel[2] as keyof typeof UNIT_MS]
  const t = Date.parse(raw)
  return Number.isNaN(t) ? null : t
}

function levelsFrom(raw: string): ReadonlySet<LogLevel> | null {
  const out = new Set<LogLevel>()
  for (const token of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    // `warn+` is warn and everything above it.
    const up = token.endsWith('+')
    const name = (up ? token.slice(0, -1) : token) as LogLevel
    const at = LEVELS.indexOf(name)
    if (at === -1) return null
    for (const l of up ? LEVELS.slice(at) : [name]) out.add(l)
  }
  return out
}

function intIn(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return n >= min && n <= max ? n : null
}

/**
 * Parses query-string filters. Returns an error message rather than quietly
 * ignoring a bad one: `level=eror` silently returning everything would look
 * like "no errors", which is exactly the wrong thing to believe.
 */
export function parseLogQuery(
  params: URLSearchParams,
  now: number = Date.now(),
): { query: LogQuery } | { error: string } {
  const get = (k: string) => params.get(k)?.trim() || null

  const levelRaw = get('level')
  const levels = levelRaw ? levelsFrom(levelRaw) : new Set<LogLevel>()
  if (!levels) return { error: `level must be one of ${LEVELS.join(', ')}, optionally with a trailing +` }

  const times: Record<'since' | 'until', number | null> = { since: null, until: null }
  for (const k of ['since', 'until'] as const) {
    const raw = get(k)
    if (!raw) continue
    const t = parseTime(raw, now)
    if (t === null) return { error: `${k} must be an ISO date or a relative time like 15m, 2h, 1d` }
    times[k] = t
  }

  const numeric: Record<'status' | 'minDurationMs', number | null> = { status: null, minDurationMs: null }
  for (const k of ['status', 'minDurationMs'] as const) {
    const raw = get(k)
    if (!raw) continue
    const n = intIn(raw, 0, Number.MAX_SAFE_INTEGER)
    if (n === null) return { error: `${k} must be a whole number` }
    numeric[k] = n
  }

  const limitRaw = get('limit')
  const limit = limitRaw ? intIn(limitRaw, 1, MAX_LIMIT) : DEFAULT_LIMIT
  if (limit === null) return { error: `limit must be between 1 and ${MAX_LIMIT}` }

  const orderRaw = get('order')
  if (orderRaw && orderRaw !== 'asc' && orderRaw !== 'desc') return { error: 'order must be asc or desc' }

  return {
    query: {
      levels,
      since: times.since,
      until: times.until,
      events: (get('event') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      route: get('route'),
      requestId: get('requestId'),
      userId: get('userId'),
      bookId: get('bookId'),
      status: numeric.status,
      minDurationMs: numeric.minDurationMs,
      q: get('q')?.toLowerCase() ?? null,
      limit,
      order: orderRaw === 'asc' ? 'asc' : 'desc',
    },
  }
}

/** Whether one event passes every filter. `line` is its raw JSON, for `q`. */
export function matches(event: LogEvent, line: string, q: LogQuery): boolean {
  if (q.levels.size > 0 && !q.levels.has(event.level)) return false
  if (q.events.length > 0) {
    const name = event.event
    const hit = q.events.some((e) => (e.endsWith('*') ? name.startsWith(e.slice(0, -1)) : name === e))
    if (!hit) return false
  }
  if (q.route !== null && event.route !== q.route) return false
  if (q.requestId !== null && event.requestId !== q.requestId) return false
  if (q.userId !== null && event.userId !== q.userId) return false
  if (q.bookId !== null && event.bookId !== q.bookId) return false
  if (q.status !== null && event.status !== q.status) return false
  if (q.minDurationMs !== null && !(typeof event.durationMs === 'number' && event.durationMs >= q.minDurationMs)) {
    return false
  }
  if (q.q !== null && !line.toLowerCase().includes(q.q)) return false
  return true
}
