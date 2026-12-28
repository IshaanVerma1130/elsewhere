export const REDACTED = '[redacted]'

/**
 * Key names whose values never reach a sink. Matched case-insensitively as
 * substrings, so `geminiApiKey` and `API_KEY` are both caught without
 * anyone having to enumerate every spelling.
 *
 * Not included: bare `auth`, `session`, or `key`. These are too broad as
 * substrings and would match legitimate fields like `author`. `authorization`
 * covers the header case, and `*token` patterns cover session tokens.
 */
const DENIED = [
  'apikey', 'api_key', 'secret', 'password', 'token',
  'authorization', 'cookie', 'databaseurl', 'database_url', 'clientsecret',
  'credential', 'privatekey', 'private_key', 'bearer',
]

function isDenied(key: string): boolean {
  const k = key.toLowerCase()
  return DENIED.some((d) => k.includes(d))
}

/**
 * Value-level patterns: KEY-name redaction (above) never sees a secret that
 * arrives inside a plain string — a stack trace, a URL, a raw header value
 * posted by the browser. These four patterns are deliberately narrow and
 * ordered:
 *
 * 1. URL userinfo — keeps scheme/user/host (the diagnostic part), drops the
 *    password.
 * 2. Secret query params — the one that matters most here: an authenticated
 *    client can post arbitrary strings to POST /api/logs, and a React error
 *    on an OAuth callback logs a stack containing `?code=...&state=...`.
 * 3. `Authorization: Bearer <token>` / `Basic <creds>` headers.
 * 4. `KEY=value` / `KEY: value` env-style assignments inside free text.
 *
 * Deliberately NOT included: generic high-entropy or base64 detection, or a
 * bare `sk-` prefix match. Those false-positive on legitimate text — storage
 * keys, file paths, book content — and a scrubber that corrupts the log is a
 * worse defect than the leak it prevents.
 */
const URL_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)([^\s/@:]+):([^\s/@]+)@/gi
const SECRET_QUERY_PARAM =
  /([?&](?:api_?key|access_token|id_token|token|key|code|secret|signature)=)[^&\s"'<]+/gi
const BEARER_TOKEN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi
const KEY_VALUE_SECRET =
  /\b([A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL)[A-Z0-9_]*)\s*[=:]\s*\S+/g

function redactString(value: string): string {
  return value
    .replace(URL_USERINFO, '$1$2:[redacted]@')
    .replace(SECRET_QUERY_PARAM, '$1[redacted]')
    .replace(BEARER_TOKEN, '$1 [redacted]')
    .replace(KEY_VALUE_SECRET, '$1=[redacted]')
}

/**
 * Redacts by KEY NAME at serialization time rather than at call sites.
 *
 * Call-site redaction fails the moment someone logs a whole config object
 * without thinking about what is inside it — which is exactly the casual
 * mistake that leaks a key. Doing it here means a secret has to be given a
 * name nobody would recognise to escape.
 *
 * Returns a copy; never mutates the input, because the caller is still
 * using that object for real work.
 */
export function redact<T>(value: T): T {
  return walk(value, new WeakSet()) as T
}

function walk(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return redactString(value)
  if (value === null || typeof value !== 'object') return value

  const obj = value as object

  // A logged object graph can legitimately contain a cycle. The logger must
  // not be the component that crashes on one. Track only ancestors on the
  // current path (by adding before recursion and removing after) so that
  // shared non-cyclic references are not confused with true cycles.
  if (seen.has(obj)) return '[circular]'
  seen.add(obj)

  let result: unknown

  if (Array.isArray(value)) {
    result = value.map((v) => walk(v, seen))
  } else if (value instanceof Error) {
    // Error is not a plain object and its useful fields are non-enumerable,
    // so spreading it would produce {}.
    //
    // The values go back through walk() rather than straight out: message
    // and stack are strings, and building the object directly skipped the
    // value-level scrubbing entirely, so a raw Error carrying `?code=...` or
    // a DATABASE_URL in its message would reach the file sink verbatim.
    // Unreachable today - every call site pre-serializes its errors into
    // plain objects, which take the branch below and are scrubbed - but it
    // is one `log.log({ event, err })` away from being live, and the value
    // of a scrubber is that it holds without anyone remembering it.
    result = walk({ name: value.name, message: value.message, stack: value.stack }, seen)
  } else {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isDenied(k) ? REDACTED : walk(v, seen)
    }
    result = out
  }

  // Remove from path set after processing. This allows shared (but non-cyclic)
  // references to be processed fresh in other branches of the tree.
  seen.delete(obj)

  return result
}
