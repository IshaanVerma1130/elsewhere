/**
 * Lists the capitalised abbreviations a set of EPUBs uses that no narration
 * domain handles yet, most frequent first, each with where it appeared.
 * The to-do list for the next rule.
 *
 *   npx tsx scripts/extract-domain-lingo.mts <book.epub> [<book.epub> ...]
 */
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { DOMAINS } from '../lib/text/narration/registry'

const ACRONYM = /\b[A-Z]{2,6}\b/g
const CONTEXT = 40

const known = new Set(
  DOMAINS.flatMap((d) => d.rules.flatMap((r) => (r.kind === 'pattern_substitution' ? [] : [r.match]))),
)

async function epubText(file: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(file))
  const pages = Object.keys(zip.files).filter((name) => /\.x?html?$/i.test(name))
  let text = ''
  for (const name of pages) {
    const html = await zip.files[name].async('string')
    text += ` ${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')}`
  }
  return text
}

async function main(files: string[]): Promise<void> {
  const counts = new Map<string, { count: number; sample: string }>()
  for (const file of files) {
    const text = await epubText(file)
    for (const match of text.matchAll(ACRONYM)) {
      const term = match[0]
      if (known.has(term)) continue
      const at = match.index ?? 0
      const entry = counts.get(term) ?? {
        count: 0,
        sample: text.slice(Math.max(0, at - CONTEXT), at + term.length + CONTEXT).trim(),
      }
      entry.count += 1
      counts.set(term, entry)
    }
  }

  console.log('| Term | Occurrences | Sample |')
  console.log('|---|---|---|')
  const top = [...counts].sort((a, b) => b[1].count - a[1].count).slice(0, 50)
  for (const [term, { count, sample }] of top) console.log(`| \`${term}\` | ${count} | "${sample}" |`)
}

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('Usage: npx tsx scripts/extract-domain-lingo.mts <book.epub> [<book.epub> ...]')
  process.exit(1)
}
main(files).catch((err) => {
  console.error(err)
  process.exit(1)
})
