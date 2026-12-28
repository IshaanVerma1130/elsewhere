import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLogQuery } from '../query'
import { readLogs } from '../reader'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const line = (sec: number, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    level: 'info',
    event: 'e',
    ts: new Date(Date.UTC(2026, 9, 7, 12, 0, sec)).toISOString(),
    ...over,
  }) + '\n'

const query = (params: Record<string, string>) => {
  const parsed = parseLogQuery(new URLSearchParams(params), Date.UTC(2026, 9, 7, 12, 1, 0))
  if (!('query' in parsed)) throw new Error(parsed.error)
  return parsed.query
}

function logsWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'logread-'))
  dirs.push(dir)
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
  return dir
}

describe('readLogs', () => {
  it('reads newest first across a rotation, stopping where the time window ends', async () => {
    // app.log.1 is the older half. The window starts at second 3, so the
    // scan must cross into the rotated file for second 3 and stop there,
    // not read on through everything before it.
    const dir = logsWith({
      'app.log.1': line(1, { event: 'old.1' }) + line(2, { event: 'old.2' }) + line(3, { event: 'old.3' }),
      'app.log': line(4, { event: 'new.4' }) + line(5, { event: 'new.5' }),
    })
    const page = await readLogs(dir, query({ since: '2026-10-07T12:00:03Z' }))
    expect(page.events.map((e) => e.event)).toEqual(['new.5', 'new.4', 'old.3'])
  })

  it('pages with nextUntil without repeating or skipping an event', async () => {
    const dir = logsWith({ 'app.log': [1, 2, 3, 4, 5].map((s) => line(s, { event: `n${s}` })).join('') })
    const seen: string[] = []
    let until: string | undefined
    for (let guard = 0; guard < 5; guard += 1) {
      const page = await readLogs(dir, query({ limit: '2', ...(until ? { until } : {}) }))
      seen.push(...page.events.map((e) => e.event))
      if (!page.nextUntil) break
      until = page.nextUntil
    }
    expect(seen).toEqual(['n5', 'n4', 'n3', 'n2', 'n1'])
  })

  it('filters by level, event prefix and text, and survives a torn line', async () => {
    const dir = logsWith({
      'app.log':
        line(1, { level: 'error', event: 'http.request.failed', msg: 'boom' }) +
        '{"level":"info","ev' + '\n' + // a write cut off by a crash
        line(2, { level: 'info', event: 'http.request.completed' }) +
        line(3, { level: 'warn', event: 'tts.slow' }),
    })
    const events = async (p: Record<string, string>) => (await readLogs(dir, query(p))).events.map((e) => e.event)
    expect(await events({ level: 'warn+' })).toEqual(['tts.slow', 'http.request.failed'])
    expect(await events({ event: 'http.*' })).toEqual(['http.request.completed', 'http.request.failed'])
    expect(await events({ q: 'BOOM' })).toEqual(['http.request.failed'])
  })
})

describe('parseLogQuery', () => {
  it('turns relative times into absolute ones, and refuses a filter it cannot read', () => {
    const now = Date.UTC(2026, 9, 7, 12, 0, 0)
    const ok = parseLogQuery(new URLSearchParams({ since: '15m' }), now)
    expect('query' in ok && ok.query.since).toBe(now - 15 * 60_000)
    // `level=eror` quietly returning everything would read as "no errors".
    expect(parseLogQuery(new URLSearchParams({ level: 'eror' }), now)).toHaveProperty('error')
  })
})
