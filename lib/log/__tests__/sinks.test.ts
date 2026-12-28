import { describe, it, expect } from 'vitest'
import { createStdoutSink } from '../sinks/stdout'
import { REDACTED } from '../redact'
import type { LogEvent } from '../types'

const ev = (over: Partial<LogEvent> = {}): LogEvent => ({
  level: 'info', event: 'test.event', ...over,
})

describe('stdout sink', () => {
  it('writes exactly one JSON line per event', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev())
    expect(lines).toHaveLength(1)
    expect(lines[0].endsWith('\n')).toBe(true)
    expect(lines[0].trimEnd().includes('\n')).toBe(false)
  })

  it('emits parseable JSON carrying level and event', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev({ event: 'auth.signin.succeeded' }))
    const parsed = JSON.parse(lines[0])
    expect(parsed.event).toBe('auth.signin.succeeded')
    expect(parsed.level).toBe('info')
  })

  it('stamps a timestamp', () => {
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev())
    expect(typeof JSON.parse(lines[0]).ts).toBe('string')
  })

  it('redacts before writing', () => {
    // The sink is the last line of defence; a caller may not have redacted.
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev({ apiKey: 'sk-live' }))
    expect(lines[0]).not.toContain('sk-live')
    expect(JSON.parse(lines[0]).apiKey).toBe(REDACTED)
  })

  it('does not throw when an event cannot be serialized', () => {
    // BigInt makes JSON.stringify throw. Losing a log line is acceptable;
    // taking down the request that emitted it is not.
    const sink = createStdoutSink(() => {})
    expect(() => sink.write(ev({ weird: BigInt(1) }))).not.toThrow()
  })

  it('overwrites caller-supplied ts with the sink timestamp', () => {
    // The sink's timestamp is authoritative: it records when the sink saw the event,
    // not when the caller thinks it should be stamped.
    const lines: string[] = []
    createStdoutSink((l) => lines.push(l)).write(ev({ ts: 'not-a-real-time' }))
    const parsed = JSON.parse(lines[0])
    expect(parsed.ts).not.toBe('not-a-real-time')
    expect(parsed.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/)  // ISO timestamp pattern
  })
})
