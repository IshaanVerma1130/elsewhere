import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  mkdtempSync, rmSync, readFileSync, existsSync, readdirSync,
  mkdirSync, writeFileSync, unlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileSink } from '../sinks/file'
import { REDACTED } from '../redact'
import type { LogEvent } from '../types'

const ev = (over: Partial<LogEvent> = {}): LogEvent => ({
  level: 'info', event: 'test.event', ...over,
})

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'logsink-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('file sink', () => {
  it('appends one JSON line per event', () => {
    const sink = createFileSink({ dir })
    sink.write(ev({ event: 'a' }))
    sink.write(ev({ event: 'b' }))
    const lines = readFileSync(join(dir, 'app.log'), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]).event).toBe('a')
  })

  it('redacts before writing to disk', () => {
    // A secret on disk outlives the process that wrote it.
    createFileSink({ dir }).write(ev({ apiKey: 'sk-live' }))
    const contents = readFileSync(join(dir, 'app.log'), 'utf8')
    expect(contents).not.toContain('sk-live')
    expect(contents).toContain(REDACTED)
  })

  it('rotates once the size cap is exceeded', () => {
    const sink = createFileSink({ dir, maxBytes: 200, maxFiles: 3 })
    for (let i = 0; i < 40; i += 1) sink.write(ev({ event: `e${i}`, pad: 'x'.repeat(50) }))
    expect(existsSync(join(dir, 'app.log'))).toBe(true)
    expect(existsSync(join(dir, 'app.log.1'))).toBe(true)
  })

  it('never keeps more than maxFiles files, so it cannot fill the disk', () => {
    // A weaker assertion (just "<=3 files total") would pass even if rotation
    // never fired at all, since a single ever-growing app.log also has <=3
    // files on disk. Pin both directions: rotation must actually happen
    // (app.log, .1, .2 all present) AND must stop at the cap (no .3).
    const sink = createFileSink({ dir, maxBytes: 200, maxFiles: 3 })
    for (let i = 0; i < 200; i += 1) sink.write(ev({ event: `e${i}`, pad: 'x'.repeat(50) }))
    expect(existsSync(join(dir, 'app.log'))).toBe(true)
    expect(existsSync(join(dir, 'app.log.1'))).toBe(true)
    expect(existsSync(join(dir, 'app.log.2'))).toBe(true)
    expect(existsSync(join(dir, 'app.log.3'))).toBe(false)
  })

  it('does not throw when the directory is unwritable', () => {
    // Losing durability is bad; taking the app down is worse. This covers
    // the constructor's mkdirSync failing (the directory never exists).
    //
    // The unwritable path is built inside this test's own tmpdir, with a
    // regular FILE occupying a parent component, so mkdirSync fails with
    // ENOTDIR on every platform. It used to be '/proc/nonexistent-cannot-
    // write', which is merely absent on macOS but is procfs on Linux -
    // where `mkdirSync(..., { recursive: true })` does not fail, it never
    // returns at all. That hung the whole suite the first time CI ran it
    // on Linux: every test green, the runner waiting forever, no output.
    const blocker = join(dir, 'not-a-directory')
    writeFileSync(blocker, '')
    const sink = createFileSink({ dir: join(blocker, 'nested') })
    expect(() => sink.write(ev())).not.toThrow()
  })

  it('does not throw when the log path itself cannot be written to', () => {
    // A different failure from the one above: the directory is perfectly
    // writable (mkdirSync in the constructor succeeds), but the write call
    // itself fails — here because something already occupies `app.log` as a
    // directory, so appendFileSync fails with EISDIR. This is the failure
    // mode the try/catch inside write() exists for; the constructor-level
    // guard above never fires here.
    mkdirSync(join(dir, 'app.log'))
    const sink = createFileSink({ dir })
    expect(() => sink.write(ev())).not.toThrow()
  })

  it('stops attempting writes once broken, and does not recover mid-run', () => {
    // Once the sink has given up, it must not retry on every event (a
    // syscall per event forever) and must not resurrect itself just because
    // the underlying problem later goes away — the process would need a
    // fresh sink for that, not silent recovery.
    const badDir = join(dir, 'blocked')
    writeFileSync(badDir, '') // occupies the path, so mkdirSync(badDir) fails
    const sink = createFileSink({ dir: badDir })
    expect(() => sink.write(ev())).not.toThrow()

    // Fix the underlying problem after the sink has already given up.
    unlinkSync(badDir)
    mkdirSync(badDir)

    expect(() => sink.write(ev())).not.toThrow()
    expect(existsSync(join(badDir, 'app.log'))).toBe(false)
  })
})
