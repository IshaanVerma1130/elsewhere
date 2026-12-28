import { parse as parseHtml, HTMLElement } from 'node-html-parser'
import { resolveHref } from './opf'
import type { WEl } from './html-to-text'

/** A note reference's own text: a number, a bracketed number, or a printer's mark. */
export const NOTE_MARKER = /^\s*[[(]?(\d{1,3}|[*†‡§¶#]+|[ivxlc]{1,5})[\])]?\s*$/i

/** Longer than this, the "note" a marker points at is a section, not a note. */
const MAX_NOTE_CHARS = 3000

const NOTE_TYPES = new Set(['footnote', 'endnote', 'rearnote', 'note'])
const BLOCK = /^(p|li|aside|div|dd|section|blockquote|td)$/i

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/** `href` as `path#id`, resolved against the document it appears in. */
export function noteKey(docHref: string, href: string): string | null {
  const hash = href.indexOf('#')
  if (hash < 0) return null
  const id = href.slice(hash + 1)
  if (!id) return null
  const file = href.slice(0, hash) ? resolveHref(dirOf(docHref), href.slice(0, hash)) : docHref
  return `${file}#${id}`
}

/**
 * Whether this link is a note reference: typed as one, or (the untyped
 * convention most converters use) a bare marker that is, or sits in, a
 * superscript, or names a note in its class, id or target.
 */
export function isNoteRef(a: WEl): boolean {
  const type = (a.getAttribute('epub:type') ?? '') + ' ' + (a.getAttribute('role') ?? '')
  if (/\bnoteref\b|doc-noteref/.test(type)) return true
  if (!NOTE_MARKER.test(a.textContent ?? '')) return false
  if (a.querySelector('sup')) return true
  // Up to the nearest block. Read through localName so the browser's DOM
  // (upload through foliate, and the reader) answers as node-html-parser does.
  // Stops below the root: node-html-parser's root has no tag, and its
  // localName getter throws on that rather than answering empty.
  for (let p = a.parentNode as WEl | null; p?.parentNode && p.localName; p = p.parentNode as WEl | null) {
    const tag = p.localName.toLowerCase()
    if (tag === 'sup') return true
    if (BLOCK.test(tag)) break
  }
  const said = `${a.getAttribute('class') ?? ''} ${a.getAttribute('id') ?? ''} ${a.getAttribute('href') ?? ''}`
  return /(^|[\s_#-])(fn|note|notes|footnote|endnote|ftn)/i.test(said)
}

const MARKER_FIRST = /^\s*[[(]?(\d{1,3}|[*†‡§¶#]+|[ivxlc]{1,5})[\])]?[.:)]?(\s+|$)/i
const BACKLINK = /^\s*(\[?\s*(back|return)\s*\]?|[↩↑⤴]\uFE0E?)\s*$/i

/** An element's words, without the links that lead back to the reference. */
function wordsOf(el: HTMLElement): string {
  const out: string[] = []
  const walk = (node: HTMLElement) => {
    for (const child of node.childNodes) {
      if (!(child instanceof HTMLElement)) {
        out.push(child.text)
        continue
      }
      const type = `${child.getAttribute('epub:type') ?? ''} ${child.getAttribute('role') ?? ''}`
      if (child.rawTagName?.toLowerCase() === 'a' && (/backlink/.test(type) || BACKLINK.test(child.text))) continue
      walk(child)
    }
  }
  walk(el)
  return out.join('').replace(/\s+/g, ' ').replace(/[↩↑⤴]\uFE0E?/g, '').trim()
}

/**
 * The block an untyped note is, from the id a reference points at: the
 * block around it, or, for an empty anchor set just before the note (the
 * calibre habit), the element after it. Never the page itself.
 */
function noteBlock(target: HTMLElement): HTMLElement | null {
  if (!target.text.trim()) return target.nextElementSibling
  for (let el: HTMLElement | null = target; el?.rawTagName; el = el.parentNode as HTMLElement | null) {
    const tag = el.rawTagName.toLowerCase()
    if (tag === 'body' || tag === 'html') return null
    if (BLOCK.test(tag)) return el
  }
  return null
}

/**
 * A note's own words, or null when the target is not a note. An untyped
 * target must START with its marker: that is what tells a note from the
 * paragraph a back-link returns to, which also holds a marker link.
 */
function noteText(target: HTMLElement): string | null {
  const typed = (target.getAttribute('epub:type') ?? '').split(/\s+/).some((t) => NOTE_TYPES.has(t))
  if (typed) return wordsOf(target).replace(MARKER_FIRST, '').trim()
  const block = noteBlock(target)
  if (!block) return null
  const words = wordsOf(block)
  return MARKER_FIRST.test(words) ? words.replace(MARKER_FIRST, '').trim() : null
}

/**
 * Every note this book's references point at, by `path#id`, read from the
 * whole book first: a reference in chapter 3 routinely points at a notes
 * file at the back. The reader shows the note beside its reference.
 */
export function collectNotes(docs: { href: string; html: string }[]): Map<string, string> {
  const roots = new Map(docs.map((d) => [d.href, parseHtml(d.html, { blockTextElements: { script: true, noscript: true, style: true } })]))
  const wanted = new Set<string>()
  for (const [href, root] of roots) {
    for (const a of root.querySelectorAll('a[href]')) {
      if (!isNoteRef(a)) continue
      const key = noteKey(href, a.getAttribute('href') ?? '')
      if (key) wanted.add(key)
    }
  }
  const notes = new Map<string, string>()
  for (const key of wanted) {
    const [file, id] = [key.slice(0, key.lastIndexOf('#')), key.slice(key.lastIndexOf('#') + 1)]
    const target = roots.get(file)?.getElementById(id)
    if (!target) continue
    const text = noteText(target)
    if (text && text.length <= MAX_NOTE_CHARS) notes.set(key, text)
  }
  return notes
}
