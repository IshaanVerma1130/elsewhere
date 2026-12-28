import { describe, it, expect, vi } from 'vitest'
import { createLogger } from '../logger'
import type { LogEvent, LogSink } from '../types'

function collector(): LogSink & { events: LogEvent[] } {
  const events: LogEvent[] = []
  return { name: 'collector', events, write: (e) => { events.push(e) } }
}

describe('createLogger', () => {
  it('writes an event to every sink', () => {
    const a = collector(); const b = collector()
    createLogger({ sinks: [a, b] }).log({ level: 'info', event: 'x' })
    expect(a.events).toHaveLength(1)
    expect(b.events).toHaveLength(1)
  })

  it('suppresses events below the minimum level', () => {
    const a = collector()
    const log = createLogger({ sinks: [a], minLevel: 'warn' })
    log.log({ level: 'debug', event: 'd' })
    log.log({ level: 'info', event: 'i' })
    log.log({ level: 'warn', event: 'w' })
    log.log({ level: 'error', event: 'e' })
    expect(a.events.map((e) => e.event)).toEqual(['w', 'e'])
  })

  it('defaults to info, so debug is off unless asked for', () => {
    const a = collector()
    createLogger({ sinks: [a] }).log({ level: 'debug', event: 'd' })
    expect(a.events).toEqual([])
  })

  it('merges child bindings into every event', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ requestId: 'r1', userId: 'u1' })
      .log({ level: 'info', event: 'x' })
    expect(a.events[0]).toMatchObject({ event: 'x', requestId: 'r1', userId: 'u1' })
  })

  it('lets an event override an inherited binding', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ bookId: 'b1' })
      .log({ level: 'info', event: 'x', bookId: 'b2' })
    expect(a.events[0].bookId).toBe('b2')
  })

  it('does not leak child bindings back to the parent', () => {
    const a = collector()
    const parent = createLogger({ sinks: [a] })
    parent.child({ requestId: 'r1' })
    parent.log({ level: 'info', event: 'x' })
    expect(a.events[0].requestId).toBeUndefined()
  })

  it('nests children', () => {
    const a = collector()
    createLogger({ sinks: [a] }).child({ requestId: 'r1' }).child({ bookId: 'b1' })
      .log({ level: 'info', event: 'x' })
    expect(a.events[0]).toMatchObject({ requestId: 'r1', bookId: 'b1' })
  })

  it('NEVER throws when a sink throws', () => {
    // The whole point. A logger that throws during an incident turns one
    // bug into two, and it runs inside catch blocks.
    const bad: LogSink = { name: 'bad', write: () => { throw new Error('sink down') } }
    const good = collector()
    const log = createLogger({ sinks: [bad, good] })
    expect(() => log.log({ level: 'error', event: 'x' })).not.toThrow()
  })

  it('keeps delivering to healthy sinks when one throws', () => {
    const bad: LogSink = { name: 'bad', write: () => { throw new Error('sink down') } }
    const good = collector()
    createLogger({ sinks: [bad, good] }).log({ level: 'error', event: 'x' })
    expect(good.events).toHaveLength(1)
  })

  it('disables a sink that keeps throwing instead of retrying forever', () => {
    const write = vi.fn(() => { throw new Error('down') })
    const bad: LogSink = { name: 'bad', write }
    const log = createLogger({ sinks: [bad] })
    for (let i = 0; i < 10; i += 1) log.log({ level: 'error', event: `e${i}` })
    // Stops after the first failure; a hot path must not pay for a dead sink.
    expect(write).toHaveBeenCalledTimes(1)
  })
})
