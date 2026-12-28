/**
 * The PDF score: how well the extractor reads a pile of real PDFs, as
 * numbers, so a change to lib/pdf is judged by more than the last file
 * somebody opened (docs/superpowers/specs/2026-11-10-pdf-parsing-design.md §4).
 *
 *   npm run pdf:score                       # corpus/pdfs/, or $PDF_CORPUS_DIR
 *   npm run pdf:score -- <dir>              # any folder of .pdf files
 *   npm run pdf:score -- --only <text>      # files whose name contains <text>
 *   npm run pdf:score -- --record           # keep these scores as the baseline
 *   npm run pdf:score -- --explain          # say which expectations each document misses
 *   npm run pdf:score -- --render <text> 3,40-42 [outDir]
 *                                           # pages as PNGs, for writing expectations
 *
 * Everything it writes goes under corpus/pdf/ (git-ignored, like the EPUB
 * survey): the books are the owner's, and so is any text taken from them.
 *
 *   corpus/pdf/dump/<id>.txt     the extraction, a block to a line
 *   corpus/pdf/expect/<id>.json  what a person who read the PDF expects of it
 *   corpus/pdf/scores.json       the recorded baseline
 *   corpus/pdf/report.md         this run
 *
 * An expectation file is written by hand from the rendered pages, never from
 * the extraction it is there to judge:
 *
 *   {
 *     "kind": "two-column paper",
 *     "inOrder": ["a few words", "then these", ...],   // must appear, in this order
 *     "absent": ["Running Head Text"],                 // must not appear at all
 *     "headings": ["1 Introduction", "2 Method"],      // must come out as headings
 *     "starts": ["When the second paragraph"],         // must begin a paragraph of their own
 *     "notes": ["words from a footnote"],              // must be in a note, and not in the text
 *     "chapters": ["Introduction", "Slings and Arrows"], // titles that must open a chapter (a part of the title is enough)
 *     "chaptersComplete": false,                       // true: the list is every chapter, which gives precision
 *     "pages": { "47": "words that begin page 47" },   // printed page labels, and the words each one starts with
 *     "headingsComplete": false,                       // true: the list is every heading
 *     "tables": 3, "figures": 5, "footnotes": 12       // counts, where known
 *   }
 *
 * Exits non-zero when a document scores worse than its recorded baseline.
 * Extraction is cached per file and per version of lib/pdf, so a second run
 * only re-reads what changed. Not part of CI: the PDFs are not in the repo.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { assembleBook } from '../lib/epub/parse'
import { htmlToText } from '../lib/epub/html-to-text'
import { extractPdf, type Pdf } from '../lib/pdf/open'
import { MAX_BOOK_BYTES } from '../lib/book/formats'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'corpus', 'pdf')
const PDFJS = path.join(ROOT, 'node_modules', 'pdfjs-dist')

type Stats = {
  file: string
  mb: number
  pages: number
  tagged: boolean
  outline: number
  chapters: number
  chars: number
  blocks: Record<string, number>
  /** Inline marks by kind (em, strong, sup, sub, code), and links. */
  marks: Record<string, number>
  notice: string | null
  seconds: number
  error?: string
}
type Expectation = {
  kind?: string
  inOrder?: string[]
  absent?: string[]
  headings?: string[]
  headingsComplete?: boolean
  starts?: string[]
  notes?: string[]
  chapters?: string[]
  chaptersComplete?: boolean
  pages?: Record<string, string>
  tables?: number
  figures?: number
  footnotes?: number
}
type Score = {
  /** Share of inOrder snippets found at all. */
  found: number | null
  /** Share of adjacent inOrder pairs that come out in that order. */
  order: number | null
  /** Occurrences of strings that should not be there. */
  leaks: number | null
  headingRecall: number | null
  headingPrecision: number | null
  /** Share of `starts` snippets that begin a block: paragraphs are cut where the page cuts them. */
  starts: number | null
  /** Share of `notes` snippets that are in a note and out of the text. */
  notes: number | null
  /** Share of `chapters` titles that open a chapter. */
  chapters: number | null
  /** Share of chapters that are in `chapters`, when that list is complete. */
  chapterPrecision: number | null
  /** Share of `pages` whose target lies where that page's words begin. */
  pages: number | null
  tables: string | null
  figures: string | null
  footnotes: string | null
}

/** Text as compared: ligatures opened, quotes and dashes levelled, one space between words. */
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/­/g, '')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

async function loadPdfJs() {
  return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
    getDocument: (o: object) => { promise: Promise<Pdf>; destroy: () => Promise<void> }
    OPS: Record<string, number>
  }
}

async function openDocument(bytes: Buffer) {
  const pdfjs = await loadPdfJs()
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: `${path.join(PDFJS, 'cmaps')}/`,
    cMapPacked: true,
    standardFontDataUrl: `${path.join(PDFJS, 'standard_fonts')}/`,
    // JPEG 2000 and JBIG2 pictures (most scans) are decoded by these; only --render needs them.
    wasmUrl: `${path.join(PDFJS, 'wasm')}/`,
    iccUrl: `${path.join(PDFJS, 'iccs')}/`,
    isEvalSupported: false,
    verbosity: 0,
  })
  return { pdfjs, task, pdf: await task.promise }
}

const idOf = (file: string, sha: string) =>
  `${path
    .basename(file, '.pdf')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32)
    .replace(/-$/, '')}-${sha.slice(0, 8)}`

/** The extractor's own source: a cached dump only counts while this is unchanged. */
async function extractorVersion(): Promise<string> {
  const hash = createHash('sha256')
  const dir = path.join(ROOT, 'lib', 'pdf')
  for (const f of (await readdir(dir)).filter((name) => name.endsWith('.ts')).sort()) hash.update(await readFile(path.join(dir, f)))
  return hash.digest('hex').slice(0, 12)
}

/** One PDF through the real extraction, as a dump (a block to a line) and its stats. */
async function extract(file: string, bytes: Buffer): Promise<{ dump: string; stats: Stats }> {
  const started = Date.now()
  const stats: Stats = {
    file: path.basename(file),
    mb: Math.round((bytes.length / 1024 / 1024) * 10) / 10,
    pages: 0,
    tagged: false,
    outline: 0,
    chapters: 0,
    chars: 0,
    blocks: {},
    marks: {},
    notice: null,
    seconds: 0,
  }
  let dump = ''
  try {
    const { pdfjs, task, pdf } = await openDocument(bytes)
    try {
      stats.pages = pdf.numPages
      const extra = pdf as unknown as { getMarkInfo?: () => Promise<{ Marked?: boolean } | null> }
      stats.tagged = Boolean((await extra.getMarkInfo?.().catch(() => null))?.Marked)
      const count = (nodes: { items?: unknown[] }[] | null): number =>
        (nodes ?? []).reduce((n, node) => n + 1 + count((node.items as { items?: unknown[] }[]) ?? null), 0)
      stats.outline = count(await pdf.getOutline().catch(() => null))

      // The same walk the upload runs, over node-html-parser's nodes in place of the browser's.
      const draft = await extractPdf(pdf, pdfjs.OPS, path.basename(file), (html) => htmlToText(html, { docHref: 'pdf' }))
      stats.notice = draft.notice
      const book = await assembleBook({
        title: draft.title,
        author: draft.author,
        chapters: draft.chapters,
        loadCover: async () => null,
        loadImage: async () => null,
      })
      stats.chapters = book.chapters.length
      const lines: string[] = []
      for (const chapter of book.chapters) {
        lines.push(`[chapter] ${chapter.title}${chapter.matter && chapter.matter !== 'body' ? ` (${chapter.matter})` : ''}`)
        stats.chars += chapter.text.length
        for (const block of chapter.blocks) {
          stats.blocks[block.kind] = (stats.blocks[block.kind] ?? 0) + 1
          for (const mark of block.marks) stats.marks[mark.kind] = (stats.marks[mark.kind] ?? 0) + 1
          const links = (block as { links?: unknown[] }).links?.length ?? 0
          if (links) stats.marks.link = (stats.marks.link ?? 0) + links
          const notes = (block as { notes?: { text?: string }[] }).notes ?? []
          if (notes.length) stats.blocks.note = (stats.blocks.note ?? 0) + notes.length
          lines.push(`[${block.kind}] ${chapter.text.slice(block.start, block.end).replace(/\s+/g, ' ')}`)
          for (const note of notes) lines.push(`[note] ${(note.text ?? '').replace(/\s+/g, ' ')}`)
        }
      }
      // Where each page's target lies in the text it points into, as the words that follow it.
      for (const chapter of draft.chapters) {
        let joined = ''
        const targets: { key: string; at: number }[] = []
        for (const part of chapter.parts) {
          if (joined) joined += '\n\n'
          for (const t of part.targets) targets.push({ key: t.key, at: t.at + joined.length })
          joined += part.text
        }
        for (const t of targets) lines.push(`[page] ${t.key.slice(5)} ${joined.slice(t.at, t.at + 60).replace(/\s+/g, ' ')}`)
      }
      dump = lines.join('\n')
    } finally {
      await task.destroy().catch(() => {})
    }
  } catch (err) {
    stats.error = err instanceof Error ? err.message : String(err)
  }
  stats.seconds = Math.round((Date.now() - started) / 100) / 10
  return { dump, stats }
}

function score(dump: string, stats: Stats, want: Expectation, explain: string[] | null = null): Score {
  const noted = dump.split('\n').filter((l) => l.startsWith('[note] ')).map((l) => norm(l.slice(7)))
  const targets = dump.split('\n').filter((l) => l.startsWith('[page] ')).map((l) => l.slice(7))
  const titles = dump.split('\n').filter((l) => l.startsWith('[chapter] ')).map((l) => norm(l.slice(10)))
  const lines = dump.split('\n').filter((l) => !l.startsWith('[chapter] ') && !l.startsWith('[note] ') && !l.startsWith('[page] '))
  const text = norm(lines.map((l) => l.replace(/^\[[a-z0-9]+\] /, '')).join(' '))
  const headings = lines.filter((l) => /^\[h[1-3]\] /.test(l)).map((l) => norm(l.replace(/^\[h[1-3]\] /, '')))

  let found: number | null = null
  let order: number | null = null
  const snippets = (want.inOrder ?? []).map(norm).filter(Boolean)
  if (snippets.length > 0) {
    const at: number[] = []
    let from = 0
    for (const s of snippets) {
      // After the one before it when it can be; anywhere, when it cannot.
      let i = text.indexOf(s, from)
      if (i < 0) i = text.indexOf(s)
      at.push(i)
      if (i >= 0) from = i + s.length
    }
    found = at.filter((i) => i >= 0).length / snippets.length
    for (const [k, i] of at.entries()) {
      if (i < 0) explain?.push(`missing: "${snippets[k]}"`)
      else if (k > 0 && !(at[k - 1] >= 0 && i > at[k - 1])) explain?.push(`out of order: "${snippets[k]}" (before "${snippets[k - 1]}")`)
    }
    const pairs = at.slice(1).map((i, k) => at[k] >= 0 && i > at[k])
    order = pairs.length > 0 ? pairs.filter(Boolean).length / pairs.length : found
  }

  let leaks: number | null = null
  if (want.absent) {
    leaks = 0
    for (const s of want.absent.map(norm).filter(Boolean)) {
      const times = text.split(s).length - 1
      leaks += times
      if (times > 0) explain?.push(`leaks ${times}x: "${s}"`)
    }
  }

  let headingRecall: number | null = null
  let headingPrecision: number | null = null
  const wanted = (want.headings ?? []).map(norm).filter(Boolean)
  if (wanted.length > 0) {
    const got = (w: string) => headings.some((h) => h === w || h.includes(w))
    headingRecall = wanted.filter(got).length / wanted.length
    for (const w of wanted) if (!got(w)) explain?.push(`not a heading: "${w}"`)
    if (want.headingsComplete) {
      headingPrecision =
        headings.length > 0 ? headings.filter((h) => wanted.some((w) => h === w || h.includes(w))).length / headings.length : 0
    }
  }

  let starts: number | null = null
  const opening = (want.starts ?? []).map(norm).filter(Boolean)
  if (opening.length > 0) {
    const blocks = lines.map((l) => norm(l.replace(/^\[[a-z0-9]+\] /, '')))
    const begins = (w: string) => blocks.some((b) => b.startsWith(w))
    starts = opening.filter(begins).length / opening.length
    for (const w of opening) if (!begins(w)) explain?.push(`does not start a paragraph: "${w}"`)
  }

  let notes: number | null = null
  const cited = (want.notes ?? []).map(norm).filter(Boolean)
  if (cited.length > 0) {
    const ok = (w: string) => noted.some((n) => n.includes(w)) && !text.includes(w)
    notes = cited.filter(ok).length / cited.length
    for (const w of cited) if (!ok(w)) explain?.push(`${text.includes(w) ? 'still in the text' : 'not in a note'}: "${w}"`)
  }

  let chapters: number | null = null
  let chapterPrecision: number | null = null
  const opens = (want.chapters ?? []).map(norm).filter(Boolean)
  if (opens.length > 0) {
    const opened = (w: string) => titles.some((t) => t === w || t.includes(w))
    chapters = opens.filter(opened).length / opens.length
    for (const w of opens) if (!opened(w)) explain?.push(`not a chapter: "${w}"`)
    if (want.chaptersComplete) chapterPrecision = titles.length > 0 ? titles.filter((t) => opens.some((w) => t === w || t.includes(w))).length / titles.length : 0
  }

  let pages: number | null = null
  const printed = Object.entries(want.pages ?? {})
  if (printed.length > 0) {
    const right = ([label, words]: [string, string]) => {
      const at = targets.find((t) => t.startsWith(`${label} `))
      return at !== undefined && norm(at.slice(label.length + 1)).startsWith(norm(words))
    }
    pages = printed.filter(right).length / printed.length
    for (const entry of printed) if (!right(entry)) explain?.push(`page ${entry[0]} does not begin "${entry[1]}": ${targets.find((t) => t.startsWith(`${entry[0]} `))?.slice(0, 80) ?? 'no target'}`)
  }

  const versus = (got: number, expected: number | undefined) => (expected === undefined ? null : `${got}/${expected}`)
  return {
    found,
    order,
    leaks,
    headingRecall,
    headingPrecision,
    starts,
    notes,
    chapters,
    chapterPrecision,
    pages,
    tables: versus(stats.blocks.table ?? 0, want.tables),
    figures: versus(stats.blocks.figure ?? 0, want.figures),
    footnotes: versus(stats.blocks.note ?? 0, want.footnotes),
  }
}

/** What got worse than the baseline, in words; empty when nothing did. */
function regressions(now: Score, was: Score | undefined): string[] {
  if (!was) return []
  const out: string[] = []
  const lower = (key: 'found' | 'order' | 'headingRecall' | 'headingPrecision' | 'starts' | 'notes' | 'chapters' | 'chapterPrecision' | 'pages') => {
    const a = now[key]
    const b = was[key]
    if (a !== null && b !== null && a < b - 0.001) out.push(`${key} ${pct(b)} → ${pct(a)}`)
  }
  lower('found')
  lower('order')
  lower('headingRecall')
  lower('headingPrecision')
  lower('starts')
  lower('notes')
  lower('chapters')
  lower('chapterPrecision')
  lower('pages')
  if (now.leaks !== null && was.leaks !== null && now.leaks > was.leaks) out.push(`leaks ${was.leaks} → ${now.leaks}`)
  return out
}

const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`)

function parsePages(spec: string, max: number): number[] {
  const out: number[] = []
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map((n) => Number.parseInt(n, 10))
    for (let n = a; n <= (b || a); n += 1) if (n >= 1 && n <= max) out.push(n)
  }
  return out
}

async function render(file: string, spec: string, outDir: string): Promise<void> {
  const { createCanvas } = await import('@napi-rs/canvas')
  const bytes = await readFile(file)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const { task, pdf } = await openDocument(bytes)
  try {
    await mkdir(outDir, { recursive: true })
    for (const n of parsePages(spec, pdf.numPages)) {
      const page = (await pdf.getPage(n)) as unknown as {
        getViewport: (o: { scale: number }) => { width: number; height: number }
        render: (o: object) => { promise: Promise<void> }
      }
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(2, 1100 / base.width) })
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise
      const out = path.join(outDir, `${idOf(file, sha)}-p${n}.png`)
      await writeFile(out, canvas.toBuffer('image/png'))
      console.log(out)
    }
  } finally {
    await task.destroy().catch(() => {})
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flag = (name: string) => {
    const i = args.indexOf(name)
    if (i < 0) return null
    return args.splice(i, 1).length > 0
  }
  const value = (name: string) => {
    const i = args.indexOf(name)
    return i < 0 ? null : args.splice(i, 2)[1] ?? null
  }
  const record = flag('--record')
  const explain = flag('--explain')
  const only = value('--only')
  const renderAt = args.indexOf('--render')
  const renderArgs = renderAt < 0 ? null : args.splice(renderAt, 4).slice(1)
  const dir = args[0] ?? process.env.PDF_CORPUS_DIR ?? path.join(ROOT, 'corpus', 'pdfs')

  if (!existsSync(dir)) {
    console.error(`No PDFs at ${dir}. Pass a folder, or set PDF_CORPUS_DIR.`)
    process.exit(2)
  }
  const files = (await readdir(dir))
    .filter((f) => /\.pdf$/i.test(f))
    .sort()
    .map((f) => path.join(dir, f))

  if (renderArgs) {
    const [match, spec, outDir] = renderArgs
    const file = files.find((f) => path.basename(f).toLowerCase().includes((match ?? '').toLowerCase()))
    if (!file || !spec) {
      console.error('--render <text in the file name> <pages, e.g. 3,40-42> [outDir]')
      process.exit(2)
    }
    await render(file, spec, outDir ?? path.join(OUT, 'pages'))
    return
  }

  await mkdir(path.join(OUT, 'dump'), { recursive: true })
  await mkdir(path.join(OUT, 'expect'), { recursive: true })
  await mkdir(path.join(OUT, '.cache'), { recursive: true })
  const version = await extractorVersion()
  const baselinePath = path.join(OUT, 'scores.json')
  const baseline: Record<string, Score> = existsSync(baselinePath) ? JSON.parse(await readFile(baselinePath, 'utf8')) : {}

  const rows: { id: string; stats: Stats; score: Score | null; worse: string[] }[] = []
  const explained: string[] = []
  for (const file of files) {
    if (only && !path.basename(file).toLowerCase().includes(only.toLowerCase())) continue
    const bytes = await readFile(file)
    const id = idOf(file, createHash('sha256').update(bytes).digest('hex'))
    const cachePath = path.join(OUT, '.cache', `${id}.${version}.json`)
    const dumpPath = path.join(OUT, 'dump', `${id}.txt`)
    // The dump is also kept beside its stats, by version: sessions sharing this folder
    // write dump/<id>.txt from whatever extractor they run, and a score must not read theirs.
    const keptDump = path.join(OUT, '.cache', `${id}.${version}.txt`)
    let stats: Stats
    let dump: string
    if (existsSync(cachePath) && existsSync(keptDump)) {
      stats = JSON.parse(await readFile(cachePath, 'utf8'))
      dump = await readFile(keptDump, 'utf8')
      await writeFile(dumpPath, dump)
    } else {
      process.stderr.write(`reading ${path.basename(file).slice(0, 60)}…\n`)
      ;({ dump, stats } = await extract(file, bytes))
      await writeFile(dumpPath, dump)
      await writeFile(keptDump, dump)
      await writeFile(cachePath, JSON.stringify(stats))
    }
    const expectPath = path.join(OUT, 'expect', `${id}.json`)
    const want: Expectation | null = existsSync(expectPath) ? JSON.parse(await readFile(expectPath, 'utf8')) : null
    const why: string[] = []
    const result = want && !stats.error ? score(dump, stats, want, why) : null
    if (explain && why.length > 0) explained.push(`${id}`, ...why.map((w) => `  ${w}`))
    rows.push({ id, stats, score: result, worse: result ? regressions(result, baseline[id]) : [] })
  }

  const report = [
    `# PDF score`,
    ``,
    `Extractor \`${version}\`, ${rows.length} documents from \`${dir}\`.`,
    ``,
    `| Document | Pages | MB | Tagged | Outline | Chapters | Sec | Found | Order | Leaks | Head. recall | Starts | In notes | Ch. found | Pages ok | Tables | Figures | Notes | |`,
    `|---|--:|--:|:-:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|`,
    ...rows.map(({ id, stats, score: s, worse }) => {
      const flags = [
        stats.error ? `ERROR: ${stats.error.slice(0, 60)}` : '',
        stats.mb * 1024 * 1024 > MAX_BOOK_BYTES ? 'over the upload limit' : '',
        stats.notice ? 'scanned pages left out' : '',
        s ? '' : stats.error ? '' : 'no expectations',
        ...worse.map((w) => `WORSE: ${w}`),
      ].filter(Boolean)
      return `| ${id} | ${stats.pages} | ${stats.mb} | ${stats.tagged ? 'yes' : ''} | ${stats.outline} | ${stats.chapters} | ${stats.seconds} | ${pct(s?.found ?? null)} | ${pct(s?.order ?? null)} | ${s?.leaks ?? '–'} | ${pct(s?.headingRecall ?? null)} | ${pct(s?.starts ?? null)} | ${pct(s?.notes ?? null)} | ${pct(s?.chapters ?? null)} | ${pct(s?.pages ?? null)} | ${s?.tables ?? '–'} | ${s?.figures ?? '–'} | ${s?.footnotes ?? '–'} | ${flags.join('; ')} |`
    }),
    ``,
  ]
  const scored = rows.filter((r) => r.score?.order !== null && r.score?.order !== undefined)
  if (scored.length > 0) {
    const orders = scored.map((r) => r.score!.order!).sort((a, b) => a - b)
    report.push(
      `Reading order: median ${pct(orders[Math.floor((orders.length - 1) / 2)])}, lowest ${pct(orders[0])}, over ${scored.length} documents.`,
      ``,
    )
  }
  await writeFile(path.join(OUT, 'report.md'), report.join('\n'))
  console.log(report.join('\n'))
  if (explained.length > 0) console.log(explained.join('\n'))

  if (record) {
    for (const row of rows) if (row.score) baseline[row.id] = row.score
    await writeFile(baselinePath, JSON.stringify(baseline, null, 2))
    console.log(`Baseline recorded for ${rows.filter((r) => r.score).length} documents.`)
    return
  }
  if (rows.some((r) => r.worse.length > 0)) process.exit(1)
}

await main()
