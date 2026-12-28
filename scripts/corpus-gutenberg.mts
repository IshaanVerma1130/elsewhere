/**
 * Runs the corpus survey over all of Project Gutenberg, 2,000 books at a
 * time, with the downloading left to a download manager (Motrix, aria2, …):
 *
 *   npm run corpus:gutenberg
 *
 * Each run does two things:
 *
 *   1. Surveys every EPUB in corpus/gutenberg-inbox/, adds it to the report,
 *      and deletes it.
 *   2. Writes the next batch's URLs to corpus/gutenberg-next.txt.
 *
 * So the loop is: run it, paste gutenberg-next.txt into the download
 * manager, save the books into corpus/gutenberg-inbox/, run it again. It
 * says when every book in the catalogue has been through.
 *
 *   --batch 500          # smaller batches
 *   --mirror <url>       # where the URLs point (default: a Gutenberg mirror)
 *   --restart            # forget progress and start over
 *
 * There is one report, corpus/report.md, rewritten each run to cover every
 * book surveyed so far. The books are not kept - all of Gutenberg will not
 * fit on this disk - so the survey cache in corpus/.cache/ is the record,
 * and it only counts for the extractor that wrote it. Change lib/epub,
 * lib/text or lib/api mid-run and the earlier batches would drop out of the
 * report, so this stops and says so instead; finish the run, or --restart.
 *
 * A book listed twice that never arrives is taken to have no EPUB and is
 * not listed again. Progress is in corpus/gutenberg-state.json.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'corpus')
const INBOX = path.join(OUT, 'gutenberg-inbox')
const NEXT = path.join(OUT, 'gutenberg-next.txt')
const STATE = path.join(OUT, 'gutenberg-state.json')
const CATALOG = path.join(OUT, 'pg_catalog.csv')
const CATALOG_URL = 'https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv'
const WEEK = 7 * 24 * 60 * 60 * 1000
/** Lists a book may appear on without arriving before it is given up on. */
const ATTEMPTS = 2

const { values: opts } = parseArgs({
  options: {
    batch: { type: 'string', default: '2000' },
    mirror: { type: 'string', default: 'https://gutenberg.pglaf.org' },
    restart: { type: 'boolean', default: false },
  },
})

type State = {
  /** The extractor version every surveyed book was surveyed with. */
  version: string | null
  done: number[]
  /** Books given up on: listed {@link ATTEMPTS} times and never downloaded. */
  missing: number[]
  /** The ids on the last list written. */
  listed: number[]
  /** How many lists each not-yet-arrived book has been on. */
  attempts: Record<string, number>
}

async function loadState(): Promise<State> {
  if (opts.restart || !existsSync(STATE)) return { version: null, done: [], missing: [], listed: [], attempts: {} }
  return JSON.parse(await readFile(STATE, 'utf8'))
}

function survey(args: string[], capture = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', path.join(ROOT, 'scripts/corpus-survey.mts'), ...args], {
      cwd: ROOT,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    })
    let out = ''
    child.stdout?.on('data', (d) => (out += d))
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`corpus survey exited ${code}`))))
  })
}

/** The survey's cache key: when it moves, earlier batches stop counting. */
async function checkVersion(state: State) {
  const version = await survey(['--version'], true)
  if (state.version && state.version !== version && state.done.length > 0) {
    throw new Error(
      `The extractor changed (${state.version} -> ${version}) after ${state.done.length} books were surveyed.\n` +
        `Their files are gone, so the report would silently lose them. Revert the change to finish this run,\n` +
        `or start again with --restart.`,
    )
  }
  state.version = version
}

/** RFC 4180: quoted fields may hold commas, newlines and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), (field = '')
    else if (c === '\n') row.push(field), rows.push(row), (row = []), (field = '')
    else if (c !== '\r') field += c
  }
  if (field || row.length) row.push(field), rows.push(row)
  return rows
}

/** Every text in the catalogue (not audio, not music), by id. */
async function catalogue(): Promise<number[]> {
  const fresh = existsSync(CATALOG) && Date.now() - (await stat(CATALOG)).mtimeMs < WEEK
  if (!fresh) {
    console.log('Fetching the Gutenberg catalogue…')
    const res = await fetch(CATALOG_URL)
    if (!res.ok) throw new Error(`Catalogue: HTTP ${res.status}`)
    await writeFile(CATALOG, await res.text())
  }
  const [header, ...rows] = parseCsv(await readFile(CATALOG, 'utf8'))
  const id = header.indexOf('Text#')
  const type = header.indexOf('Type')
  return rows
    .filter((r) => r[type] === 'Text')
    .map((r) => Number(r[id]))
    .filter(Number.isInteger)
    .sort((a, b) => a - b)
}

/**
 * The finished books in the inbox, by id. A download manager names the file
 * after the URL (pg123-images-3.epub), and keeps a control file beside one
 * still in progress (aria2, which Motrix runs, writes `<file>.aria2`).
 */
async function inbox(): Promise<Map<number, string>> {
  const names = existsSync(INBOX) ? await readdir(INBOX) : []
  const books = new Map<number, string>()
  for (const name of names) {
    const id = /^pg(\d+)\b.*\.epub$/i.exec(name)?.[1]
    if (id && !names.includes(`${name}.aria2`)) books.set(Number(id), name)
  }
  return books
}

async function main() {
  await mkdir(INBOX, { recursive: true })
  const state = await loadState()
  const all = await catalogue()
  await checkVersion(state)

  const arrived = await inbox()
  if (arrived.size > 0) {
    // Surveyed as a folder of their own, so a half-written file left behind
    // in the inbox cannot be counted as a book.
    const batch = path.join(OUT, 'gutenberg-surveying')
    await rm(batch, { recursive: true, force: true })
    await mkdir(batch)
    for (const name of arrived.values()) await rename(path.join(INBOX, name), path.join(batch, name))
    await survey(['--cumulative', batch])
    await rm(batch, { recursive: true, force: true })

    const done = new Set(state.done)
    for (const id of arrived.keys()) done.add(id), delete state.attempts[id]
    state.done = [...done]
    state.missing = state.missing.filter((id) => !done.has(id))
  }
  // Whatever was listed and has not come either failed or has no EPUB; a
  // second miss settles it. Only counted when a batch did arrive, so running
  // this twice without downloading anything gives up on nothing.
  if (arrived.size > 0) {
    const done = new Set(state.done)
    for (const id of state.listed.filter((id) => !done.has(id))) {
      state.attempts[id] = (state.attempts[id] ?? 0) + 1
      if (state.attempts[id] >= ATTEMPTS) state.missing.push(id), delete state.attempts[id]
    }
  }

  const settled = new Set([...state.done, ...state.missing])
  const todo = all.filter((id) => !settled.has(id))
  state.listed = todo.slice(0, Number(opts.batch))
  await writeFile(STATE, JSON.stringify(state))

  console.log(
    `\n${state.done.length} of ${all.length} books surveyed` +
      (arrived.size ? ` (${arrived.size} this run)` : '') +
      `, ${state.missing.length} without an EPUB, ${todo.length} to go.`,
  )
  if (todo.length === 0) {
    await rm(NEXT, { force: true })
    console.log('Every book in the catalogue is through. corpus/report.md is the whole of it.')
    return
  }
  await writeFile(NEXT, state.listed.map((id) => `${opts.mirror}/cache/epub/${id}/pg${id}-images-3.epub`).join('\n') + '\n')
  console.log(`Next: ${state.listed.length} URLs in corpus/gutenberg-next.txt -> download into corpus/gutenberg-inbox/, then run again.`)
}

await main()
