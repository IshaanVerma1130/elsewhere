import { describe, it, expect } from 'vitest'
import { redact, REDACTED } from '../redact'

describe('redact', () => {
  it('replaces a denied key at the top level', () => {
    expect(redact({ apiKey: 'sk-live-123' })).toEqual({ apiKey: REDACTED })
  })

  it('matches denied keys case-insensitively and as a substring', () => {
    // A secret must not survive by being called something slightly different.
    const out = redact({
      API_KEY: 'a', geminiApiKey: 'b', AUTH_SECRET: 'c',
      clientSecret: 'd', Authorization: 'e', Cookie: 'f',
      DATABASE_URL: 'g', sessionToken: 'h', userPassword: 'i',
    })
    expect(Object.values(out)).toEqual(Array(9).fill(REDACTED))
  })

  it('redacts secrets nested inside objects', () => {
    // The whole point: someone logs a config object without thinking.
    expect(redact({ cfg: { deep: { apiKey: 'x' } } })).toEqual({
      cfg: { deep: { apiKey: REDACTED } },
    })
  })

  it('redacts secrets nested inside arrays', () => {
    expect(redact({ items: [{ token: 'x' }, { safe: 'y' }] })).toEqual({
      items: [{ token: REDACTED }, { safe: 'y' }],
    })
  })

  it('leaves safe identifiers alone', () => {
    const safe = { requestId: 'r1', userId: 'u1', bookId: 'b1', chunkIndex: 3 }
    expect(redact(safe)).toEqual(safe)
  })

  it('does not mutate its input', () => {
    const input = { apiKey: 'secret' }
    redact(input)
    expect(input.apiKey).toBe('secret')
  })

  it('survives a cycle instead of overflowing the stack', () => {
    // A logged object graph can legitimately contain a cycle; the logger
    // must not be the thing that crashes on it.
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a
    expect(() => redact(a)).not.toThrow()
  })

  it('preserves shared non-cyclic references in both positions', () => {
    // A shared object that appears under two different keys should be
    // fully preserved in both, not marked [circular] in the second.
    const shared = { x: 1 }
    const result = redact({ a: shared, b: shared })
    expect(result.a).toEqual({ x: 1 })
    expect(result.b).toEqual({ x: 1 })
    // Confirm both are actual objects, not '[circular]'
    expect(typeof result.a).toBe('object')
    expect(typeof result.b).toBe('object')
  })

  it('marks genuine self-references as [circular]', () => {
    // A genuine cycle (self-reference) should be caught and marked [circular].
    const cyclic: Record<string, unknown> = { name: 'self-ref' }
    cyclic.self = cyclic
    const result = redact(cyclic)
    expect(result.self).toBe('[circular]')
  })

  it('redacts new secret key patterns', () => {
    // Additional patterns that must be redacted: credential, privatekey,
    // private_key, bearer.
    const out = redact({
      credential: 'secret1',
      Credential: 'secret2',
      privateKey: 'secret3',
      PRIVATE_KEY: 'secret4',
      bearer: 'secret5',
      Bearer: 'secret6',
    })
    expect(Object.values(out)).toEqual(Array(6).fill(REDACTED))
  })

  it('passes primitives and null through untouched', () => {
    expect(redact('hello')).toBe('hello')
    expect(redact(42)).toBe(42)
    expect(redact(null)).toBe(null)
  })

  describe('value-level redaction (secrets inside strings, not just key names)', () => {
    // Positives: one per pattern, in the order they are applied.

    it('redacts a password out of a URL userinfo segment, keeping scheme/user/host', () => {
      const out = redact('postgres://myuser:hunter2@db.example.com:5432/mydb')
      expect(out).toBe('postgres://myuser:[redacted]@db.example.com:5432/mydb')
    })

    it('redacts a secret query param value', () => {
      const out = redact('https://oauth.example.com/callback?code=abc123&state=xyz')
      expect(out).toBe('https://oauth.example.com/callback?code=[redacted]&state=xyz')
    })

    it('redacts a Bearer token', () => {
      const out = redact('Authorization: Bearer abcdef1234567890')
      expect(out).toBe('Authorization: Bearer [redacted]')
    })

    it('redacts a KEY=value / KEY: value secret assignment inside free text', () => {
      expect(redact('GEMINI_API_KEY: abc123def456')).toBe('GEMINI_API_KEY=[redacted]')
      expect(redact('STRIPE_SECRET_KEY=sk_live_abcd1234')).toBe('STRIPE_SECRET_KEY=[redacted]')
    })

    // Negatives: real content that must come back BYTE-IDENTICAL. If any of
    // these is altered, the pattern above is too greedy against real data.

    it('leaves a book titled "The Secret Garden" untouched', () => {
      const title = 'The Secret Garden'
      expect(redact(title)).toBe(title)
    })

    it('leaves an author field untouched', () => {
      const author = 'Frances Hodgson Burnett'
      expect(redact(author)).toBe(author)
    })

    it('leaves a prose sentence containing "code=" (no query delimiter) untouched', () => {
      const sentence = 'The error message included code=42 in the stack trace.'
      expect(redact(sentence)).toBe(sentence)
    })

    it('redacts a secret string nested as a field value, not just at the top level', () => {
      const out = redact({
        msg: 'Fetch failed for https://api.example.com/x?api_key=live_abc123&x=1',
      })
      expect(out).toEqual({
        msg: 'Fetch failed for https://api.example.com/x?api_key=[redacted]&x=1',
      })
    })
  })
})

describe('a raw Error logged as a value', () => {
  // walk() builds {name, message, stack} for an Error directly, which used to
  // skip value-level scrubbing entirely. Every call site pre-serializes today,
  // so this was unreachable - but a scrubber is only worth having if it holds
  // without the next caller remembering to.
  it('scrubs a connection string out of the message', () => {
    const err = new Error('connect ECONNREFUSED postgres://postgres:hunter2@10.0.0.4:5432/audiobook')
    const out = JSON.stringify(redact({ event: 'db.failed', err }))
    expect(out).not.toContain('hunter2')
    expect(out).toContain('[redacted]')
    // The diagnostic half survives: this has to stay useful in an incident.
    expect(out).toContain('10.0.0.4:5432')
  })

  it('scrubs an OAuth code out of the stack', () => {
    const err = new Error('render failed')
    err.stack = 'Error: render failed\n    at /api/auth/callback?code=4/0AY0e-g7abcdefgh&state=xyz'
    const out = JSON.stringify(redact({ event: 'app.react.error', err }))
    expect(out).not.toContain('4/0AY0e-g7abcdefgh')
    expect(out).toContain('[redacted]')
  })

  it('still reports the error name and an innocuous message unchanged', () => {
    const err = new TypeError('Cannot read properties of undefined')
    const out = redact({ err }) as { err: { name: string; message: string } }
    expect(out.err.name).toBe('TypeError')
    expect(out.err.message).toBe('Cannot read properties of undefined')
  })

  it('does not break the cycle guard', () => {
    // walk() adds the Error to `seen` before recursing into the object it
    // builds; getting that bookkeeping wrong would report '[circular]' for a
    // perfectly ordinary error.
    const err = new Error('boom')
    const out = redact({ a: err, b: err }) as Record<string, { message?: string }>
    expect(out.a.message).toBe('boom')
    expect(out.b.message).toBe('boom')
  })
})

describe('diagnostic fields that merely look like secrets', () => {
  // DENIED is matched as a substring, which is why bare 'auth', 'session' and
  // 'key' were refused - 'auth' matches 'author', and this is a book app.
  // 'token' has the same problem: it matches 'tokens', and a phoneme COUNT
  // came out [redacted] in a real log, taking the one number that says
  // whether a segment was truncated.
  it('redacts a field actually named token', () => {
    const out = redact({ token: 'ghp_secretvalue' }) as Record<string, unknown>
    expect(out.token).toBe('[redacted]')
  })

  it('still redacts the compound secret names', () => {
    const out = redact({ apiKey: 'x', accessToken: 'y', clientSecret: 'z' }) as Record<string, unknown>
    expect(Object.values(out)).toEqual(['[redacted]', '[redacted]', '[redacted]'])
  })

  it('lets the phoneme count through, because it is a number not a credential', () => {
    const out = redact({ event: 'tts.segment.resplit', phonemeCount: 612 }) as Record<string, unknown>
    expect(out.phonemeCount).toBe(612)
  })
})
