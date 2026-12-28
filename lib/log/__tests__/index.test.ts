import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selectSinks, getLogger, __resetLoggerForTests } from '../index'
import { readLogs } from '../reader'
import { parseLogQuery } from '../query'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('selectSinks', () => {
  it('always includes stdout', () => {
    expect(selectSinks({ NODE_ENV: 'production' }).map((s) => s.name).sort())
      .toEqual(['funnel', 'stdout'])
  })

  it('adds the file sink when LOG_DIR is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'logsel-')); dirs.push(dir)
    expect(selectSinks({ LOG_DIR: dir }).map((s) => s.name).sort())
      .toEqual(['file', 'funnel', 'stdout'])
  })

  it('writes files by default in development, without being asked', () => {
    // Deliberate. stdout scrolls away, and by the time anyone asks what happened the
    // evidence is gone. This cost three debugging sessions before it changed.
    expect(selectSinks({}).map((s) => s.name).sort()).toEqual(['file', 'funnel', 'stdout'])
  })

  it('does not write files in production unless LOG_DIR says so', () => {
    // Vercel's filesystem is ephemeral; writing there is pure waste.
    expect(selectSinks({ NODE_ENV: 'production' }).map((s) => s.name)).not.toContain('file')
  })

  it('treats an explicitly empty LOG_DIR as off, not as the working directory', () => {
    // LOG_DIR= in a .env file yields '', which would otherwise scatter log
    // files through the repo root.
    expect(selectSinks({ LOG_DIR: '' }).map((s) => s.name)).not.toContain('file')
  })

  it('treats an empty LOG_DIR as unset rather than writing to the cwd', () => {
    // `LOG_DIR=` in a .env file yields '' — which would otherwise resolve
    // to the working directory and scatter logs through the repo.
    expect(selectSinks({ LOG_DIR: '' }).map((s) => s.name)).not.toContain('file')
  })
})

describe('getLogger / __resetLoggerForTests', () => {
  // getLogger() reads process.env at call time and caches on the module.
  // Snapshot and restore every key it (or selectSinks) consults so these
  // tests cannot leak configuration into the rest of the suite - this repo
  // runs test files serially against shared state, and a leaked LOG_DIR
  // would start writing files during unrelated tests.
  const keys = ['LOG_LEVEL', 'LOG_DIR', 'LOG_FILE_MAX_BYTES', 'LOG_FILE_MAX_FILES'] as const
  const saved: Partial<Record<(typeof keys)[number], string | undefined>> = {}
  let logs: string

  // What was logged, read back the way /logs does: through the file.
  const written = async () => {
    const parsed = parseLogQuery(new URLSearchParams({ order: 'asc' }))
    if (!('query' in parsed)) throw new Error(parsed.error)
    return (await readLogs(logs, parsed.query)).events.map((e) => e.event)
  }

  beforeEach(() => {
    for (const k of keys) saved[k] = process.env[k]
    logs = mkdtempSync(join(tmpdir(), 'logidx-'))
    dirs.push(logs)
    process.env.LOG_DIR = logs
    __resetLoggerForTests()
  })

  afterEach(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
    __resetLoggerForTests()
  })

  it('memoizes: two calls return the same instance', () => {
    const a = getLogger()
    const b = getLogger()
    expect(a).toBe(b)
  })

  it('honours a valid LOG_LEVEL', async () => {
    process.env.LOG_LEVEL = 'warn'
    const logger = getLogger()
    logger.log({ level: 'info', event: 'below.threshold' })
    logger.log({ level: 'warn', event: 'at.threshold' })
    expect(await written()).toEqual(['at.threshold'])
  })

  it('falls back to a real level for an unrecognised LOG_LEVEL, never to -1', async () => {
    // If 'loud' reached LEVELS.indexOf unchecked it would yield -1, and -1 as
    // a threshold lets EVERYTHING through - including levels below the
    // production floor. Checked in production, where the fallback is 'info'.
    vi.stubEnv('NODE_ENV', 'production')
    process.env.LOG_LEVEL = 'loud'
    try {
      const logger = getLogger()
      logger.log({ level: 'debug', event: 'below.default' })
      logger.log({ level: 'info', event: 'at.default' })
      expect(await written()).toEqual(['at.default'])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('keeps debug in development, so a stuck run is distinguishable from a slow one', async () => {
    // tts.segment.synthesized is debug. Dropped, a hung generation and a slow
    // one produce byte-identical logs - which is exactly what happened.
    delete process.env.LOG_LEVEL
    getLogger().log({ level: 'debug', event: 'segment.detail' })
    expect(await written()).toContain('segment.detail')
  })

  it('__resetLoggerForTests drops the cached logger', () => {
    const first = getLogger()
    __resetLoggerForTests()
    expect(getLogger()).not.toBe(first)
  })
})
