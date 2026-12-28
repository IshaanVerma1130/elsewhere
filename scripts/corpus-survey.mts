/**
 * The corpus survey: what formatting a pile of EPUBs uses that the reader
 * loses, and how each book fares through the real upload path.
 *
 * Put books in corpus/books/ (git-ignored, any depth) and run:
 *
 *   npm run corpus                  # corpus/books/
 *   npm run corpus -- <dir> <dir>   # or any folders of .epub files
 *   npm run corpus -- --cumulative <dir>
 *                                   # survey <dir>, then report on every
 *                                   # book in the cache, books on disk or not
 *   npm run corpus -- --version     # print the extractor version and exit
 *
 * Writes corpus/report.md - a to-do list ranked by how many books need each
 * item, with samples of the markup - and corpus/report.json with all of it.
 *
 * Each book goes through parseEpub and the server's own validation, so a
 * book that would fail to upload, or a chapter the server would refuse,
 * shows up here first. Results are cached per book in corpus/.cache/, keyed
 * by the extractor's own source: adding books surveys only the new ones,
 * and changing the extractor surveys everything again.
 *
 * --cumulative is what scripts/corpus-gutenberg.mts uses: it surveys a batch,
 * deletes the books, and the report still counts every earlier batch, because
 * the cache is the record. A cached result only counts while the extractor
 * is unchanged, so changing it means surveying the books again.
 *
 * Books are read, never executed.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import { parseEpub } from '../lib/epub/parse'
import { surveyBook, type Feature, type Status } from '../lib/epub/survey'
import { parseChaptersBody } from '../lib/api/validation'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'corpus')
const CACHE = path.join(OUT, '.cache')

type Extraction = {
  title?: string
  error?: string
  chapters?: number
  chars?: number
  blocks?: Record<string, number>
  marks?: Record<string, number>
  formulas?: number
  notes?: number
  /** Links into the book, and out of it. */
  links?: { book: number; web: number }
  endMarks?: number
  images?: number
  /** Chapters the server would refuse, and why. */
  rejects?: string[]
}
type BookResult = { file: string; sha: string; features: Feature[]; extraction: Extraction }

async function epubsIn(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await epubsIn(p)))
    else if (entry.name.toLowerCase().endsWith('.epub')) out.push(p)
  }
  return out
}

/** The extractor's own source: when it changes, every cached result is stale. */
async function extractorVersion(): Promise<string> {
  const hash = createHash('sha1')
  const dirs = ['lib/epub', 'lib/text', 'lib/api']
  for (const dir of dirs) {
    for (const f of (await readdir(path.join(ROOT, dir))).filter((f) => f.endsWith('.ts')).sort()) {
      hash.update(await readFile(path.join(ROOT, dir, f)))
    }
  }
  hash.update(await readFile(new URL(import.meta.url)))
  return hash.digest('hex').slice(0, 12)
}

const count = <T,>(items: T[], key: (t: T) => string) =>
  items.reduce<Record<string, number>>((acc, t) => ((acc[key(t)] = (acc[key(t)] ?? 0) + 1), acc), {})

async function surveyOne(file: string, bytes: Buffer, sha: string): Promise<BookResult> {
  const zip = await JSZip.loadAsync(bytes)
  const names = Object.keys(zip.files)
  const docs = await Promise.all(
    names.filter((n) => /\.x?html?$/i.test(n)).map(async (n) => ({ file: n, html: await zip.files[n].async('string') })),
  )
  const css = await Promise.all(names.filter((n) => /\.css$/i.test(n)).map((n) => zip.files[n].async('string')))
  const features = surveyBook(docs, css)

  let extraction: Extraction
  try {
    const book = await parseEpub(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    const blocks = book.chapters.flatMap((c) => c.blocks ?? [])
    const rejects: string[] = []
    for (const c of book.chapters) {
      try {
        parseChaptersBody({ chapters: [{ index: 0, title: c.title, text: c.text, blocks: c.blocks }] })
      } catch (e) {
        rejects.push(`${c.title}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    extraction = {
      title: book.title,
      chapters: book.chapters.length,
      chars: book.chapters.reduce((n, c) => n + c.text.length, 0),
      blocks: count(blocks, (b) => b.kind),
      marks: count(blocks.flatMap((b) => b.marks), (m) => m.kind),
      formulas: blocks.reduce((n, b) => n + (b.maths?.length ?? 0), 0),
      notes: blocks.reduce((n, b) => n + (b.notes?.length ?? 0), 0),
      links: {
        book: blocks.reduce((n, b) => n + (b.links?.filter((l) => l.chapter !== undefined).length ?? 0), 0),
        web: blocks.reduce((n, b) => n + (b.links?.filter((l) => l.href).length ?? 0), 0),
      },
      endMarks: blocks.filter((b) => b.endMark).length,
      images: book.images.length,
      rejects,
    }
  } catch (e) {
    extraction = { error: e instanceof Error ? e.message : String(e) }
  }
  return { file: path.basename(file), sha, features, extraction }
}

type Row = {
  kind: Feature['kind']
  name: string
  status: Status
  books: string[]
  count: number
  chars: number
  samples: { book: string; file: string; html: string; size: number | null }[]
}

/**
 * Folds books in one at a time, keeping only the samples that can still make
 * the cut, so a cumulative report over tens of thousands of books never holds
 * all their samples at once.
 */
class Aggregate {
  rows = new Map<string, Row>()

  add(r: BookResult) {
    const book = r.extraction.title ?? r.file
    for (const f of r.features) {
      const key = `${f.kind}\u0000${f.name}`
      const row = this.rows.get(key) ?? { kind: f.kind, name: f.name, status: f.status, books: [], count: 0, chars: 0, samples: [] }
      row.books.push(book)
      row.count += f.count
      row.chars += f.chars
      row.samples = topSamples([...row.samples, ...f.samples.map((s) => ({ book, ...s }))])
      this.rows.set(key, row)
    }
  }

  sorted(): Row[] {
    return [...this.rows.values()].sort((a, b) => b.books.length - a.books.length || b.chars - a.chars)
  }
}

/**
 * The three smallest examples with words in them, from different books.
 * (Infinity, for an example with none, comes back from the cache as null.)
 */
function topSamples(samples: Row['samples']): Row['samples'] {
  const ranked = samples.sort((a, b) => (a.size ?? Infinity) - (b.size ?? Infinity))
  return ranked.filter((s, i) => ranked.findIndex((t) => t.book === s.book) === i).slice(0, 3)
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')

type Book = Pick<BookResult, 'file' | 'extraction'>

function markdown(results: Book[], rows: Row[], version: string): string {
  const failed = results.filter((r) => r.extraction.error)
  const rejected = results.filter((r) => r.extraction.rejects?.length)
  const lost = rows.filter((r) => r.status === 'flattened' || (r.status === 'ignored' && r.kind === 'style'))
  const semantics = rows.filter((r) => r.status === 'ignored' && r.kind !== 'style')
  const dropped = rows.filter((r) => r.status === 'dropped')
  const table = (list: Row[], limit: number) =>
    [
      '| Feature | Books | Elements | Text chars | Example |',
      '|---|---:|---:|---:|---|',
      ...list
        .slice(0, limit)
        .map((r) => `| \`${cell(r.kind === 'tag' ? `<${r.name}>` : `${r.kind}: ${r.name}`)}\` | ${r.books.length} | ${r.count} | ${r.chars} | ${cell(r.samples[0]?.book.slice(0, 40) ?? '')} |`),
      list.length > limit ? `\n…and ${list.length - limit} more in report.json.` : '',
    ].join('\n')

  return [
    `# Corpus survey`,
    '',
    `${results.length} books · extractor ${version} · ${new Date().toISOString().slice(0, 10)}`,
    '',
    `- Failed to parse: **${failed.length}**${failed.map((r) => `\n  - ${r.file}: ${r.extraction.error}`).join('')}`,
    `- With chapters the server would refuse: **${rejected.length}**${rejected.map((r) => `\n  - ${r.extraction.title ?? r.file}: ${r.extraction.rejects!.slice(0, 3).join('; ')}`).join('')}`,
    '',
    '## Formatting the reader loses',
    '',
    'Tags kept as plain text, and stylesheet or inline declarations nothing reads. Ranked by how many books use each.',
    '',
    table(lost, 80),
    '',
    '## Dropped with their contents',
    '',
    table(dropped, 30),
    '',
    '## Semantics nothing reads (epub:type, role)',
    '',
    'Often harmless (`chapter`, `bodymatter`); worth a look where one names formatting (`pullquote`, `epigraph`).',
    '',
    table(semantics, 50),
    '',
    '## Samples',
    '',
    ...lost.slice(0, 30).flatMap((r) => [
      `### ${r.kind === 'tag' ? `<${r.name}>` : `${r.kind}: ${r.name}`}`,
      '',
      ...r.samples.map((s) => `${s.book} — \`${s.file}\`\n\n\`\`\`html\n${s.html}\n\`\`\`\n`),
    ]),
    '## Books',
    '',
    '| Book | Chapters | Chars | Tables | Code | Formulas | Notes | Links in / out | Images | Refused |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map((r) => {
      const e = r.extraction
      return e.error
        ? `| ${cell(r.file)} | failed: ${cell(e.error)} ||||||||| `
        : `| ${cell((e.title ?? r.file).slice(0, 50))} | ${e.chapters} | ${e.chars} | ${e.blocks?.table ?? 0} | ${e.blocks?.code ?? 0} | ${e.formulas} | ${e.notes} | ${e.links?.book ?? 0} / ${e.links?.web ?? 0} | ${e.images} | ${e.rejects?.length ?? 0} |`
    }),
    '',
  ].join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const version = await extractorVersion()
  if (args.includes('--version')) {
    console.log(version)
    return
  }
  const cumulative = args.includes('--cumulative')
  const named = args.filter((a) => !a.startsWith('--'))
  const dirs = named.length > 0 ? named : [path.join(OUT, 'books')]
  const files = (await Promise.all(dirs.map((d) => epubsIn(path.resolve(d))))).flat()
  if (files.length === 0 && !cumulative) {
    console.log(`No .epub files in ${dirs.join(', ')}.\nPut books in corpus/books/ (git-ignored) and run again.`)
    await mkdir(path.join(OUT, 'books'), { recursive: true })
    return
  }
  await mkdir(CACHE, { recursive: true })
  const suffix = `-${version}.json`
  const books: Book[] = []
  const agg = new Aggregate()
  const seen = new Set<string>()
  const include = (result: BookResult) => {
    seen.add(result.sha)
    books.push({ file: result.file, extraction: result.extraction })
    agg.add(result)
  }
  for (const [i, file] of files.entries()) {
    const bytes = await readFile(file)
    const sha = createHash('sha1').update(bytes).digest('hex')
    if (seen.has(sha)) continue
    const cached = path.join(CACHE, `${sha}${suffix}`)
    let result: BookResult
    if (existsSync(cached)) {
      result = JSON.parse(await readFile(cached, 'utf8'))
    } else {
      process.stdout.write(`[${i + 1}/${files.length}] ${path.basename(file)}\n`)
      result = await surveyOne(file, bytes, sha)
      await writeFile(cached, JSON.stringify(result))
    }
    include(result)
  }
  if (cumulative) {
    for (const name of (await readdir(CACHE)).filter((n) => n.endsWith(suffix)).sort()) {
      if (seen.has(name.slice(0, -suffix.length))) continue
      include(JSON.parse(await readFile(path.join(CACHE, name), 'utf8')))
    }
  }
  const rows = agg.sorted()
  const report = {
    version,
    books: books.map((r) => ({ file: r.file, ...r.extraction })),
    // Every book's name under every feature runs to hundreds of megabytes
    // over the whole of Gutenberg: the count and a handful say enough.
    features: rows.map(({ books, ...r }) => ({ ...r, books: books.length, someBooks: books.slice(0, 20) })),
  }
  await writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1))
  await writeFile(path.join(OUT, 'report.md'), markdown(books, rows, version))
  const lost = rows.filter((r) => r.status === 'flattened' || (r.status === 'ignored' && r.kind === 'style')).length
  console.log(`${books.length} books surveyed. ${lost} kinds of formatting lost. corpus/report.md`)
}

await main()
