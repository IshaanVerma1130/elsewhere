/**
 * Web addresses written out in a book's prose, found so the reader can make
 * them clickable.
 *
 * Found at layout, from the text, rather than kept from the EPUB's own
 * <a href>: ingestion has always dropped those, the EPUB is not kept after
 * ingest, and this way every book already on a shelf gets it too.
 *
 * Only http and https ever come out. The pattern cannot match another
 * scheme, and the href is parsed again as a URL and its protocol checked,
 * so nothing in a book's text can become a javascript: or data: link.
 */

export type FoundUrl = { start: number; end: number; href: string }

/** "https://…", "http://…" or "www.…", up to whitespace or something that cannot be in a bare address. */
const CANDIDATE = /\b(?:https?:\/\/|www\.)[^\s<>"`{}|\\^]+/gi

/** What a sentence puts after an address: "see example.com." means example.com. */
const TRAILING = /[.,;:!?'"’”»)\]]$/

function trim(raw: string): string {
  let url = raw
  while (TRAILING.test(url)) {
    const last = url[url.length - 1]
    // A closing bracket that closes one opened inside the address is part
    // of it: https://en.wikipedia.org/wiki/Mercury_(planet).
    if (last === ')' && count(url, '(') >= count(url, ')')) break
    if (last === ']' && count(url, '[') >= count(url, ']')) break
    url = url.slice(0, -1)
  }
  return url
}

function count(s: string, ch: string): number {
  let n = 0
  for (const c of s) if (c === ch) n += 1
  return n
}

export function findUrls(text: string): FoundUrl[] {
  const out: FoundUrl[] = []
  for (const match of text.matchAll(CANDIDATE)) {
    const url = trim(match[0])
    const href = /^www\./i.test(url) ? `https://${url}` : url
    let parsed: URL
    try {
      parsed = new URL(href)
    } catch {
      continue
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue
    // "www." alone, or "http://localhost": not an address on the web.
    if (!parsed.hostname.includes('.')) continue
    out.push({ start: match.index, end: match.index + url.length, href: parsed.href })
  }
  return out
}
