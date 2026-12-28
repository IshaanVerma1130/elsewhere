import { describe, it, expect } from 'vitest'
import { scrubEvent } from '../scrub'

describe('what reaches Sentry', () => {
  it('never sends the book', () => {
    // POST /api/books/[id]/chapters carries entire chapters of a
    // user's book in its body, and the SDK attaches request data by
    // default. This protects a promise the privacy policy makes.
    const event = {
      request: {
        url: 'https://example.com/api/books/b1/chapters',
        data: { chapters: [{ text: 'It was a bright cold day in April' }] },
        headers: { cookie: 'session=abc', 'content-type': 'application/json' },
      },
      user: { id: 'u1', email: 'reader@example.com', ip_address: '1.2.3.4' },
    }

    const out = scrubEvent(structuredClone(event) as never) as unknown as typeof event

    expect(JSON.stringify(out)).not.toContain('bright cold day')
    expect(out.request.data).toBeUndefined()
    expect(out.request.headers.cookie).toBeUndefined()
    expect(out.user.email).toBeUndefined()
    expect(out.user.ip_address).toBeUndefined()
    expect(out.user.id).toBe('u1')
    expect(out.request.url).toBe('https://example.com/api/books/b1/chapters')
  })

  it('never sends a local variable captured on the stack', () => {
    // @sentry/node-core's default integrations include
    // localVariablesIntegration, which attaches the local scope of
    // each stack frame to exception.values[].stacktrace.frames[].vars.
    // A frame inside lib/pipeline/ingest.ts holds the chapter text in
    // a local variable when it throws, so this reaches Sentry unless
    // stripped even though it is nowhere named in request/user.
    const event = {
      exception: {
        values: [
          {
            type: 'Error',
            value: 'parse failed',
            stacktrace: {
              frames: [
                { filename: 'lib/pipeline/ingest.ts', function: 'addChapters' },
                {
                  filename: 'lib/pipeline/ingest.ts',
                  function: 'parseChaptersBody',
                  vars: { text: 'It was a bright cold day in April' },
                },
              ],
            },
          },
        ],
      },
    }

    const out = scrubEvent(structuredClone(event) as never) as unknown as typeof event

    expect(JSON.stringify(out)).not.toContain('bright cold day')
    expect(out.exception.values[0].stacktrace.frames[1].vars).toBeUndefined()
    // the rest of the frame (needed to locate the bug) survives
    expect(out.exception.values[0].stacktrace.frames[1].function).toBe('parseChaptersBody')
  })
})
