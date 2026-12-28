import DOMPurify from 'dompurify'
import { isNoteRef } from '@/lib/epub/notes'
import type { WEl } from '@/lib/epub/html-to-text'
import { speakMath } from '@/lib/epub/math-speech'
import { cleanDeclarations, PART_CLASS } from './css-clean'

/**
 * One section of a book, made safe to set in our own page.
 *
 * The reader shows the book's own markup now, so what the upload stores is
 * the section's DOM with everything active or remote taken out: scripts,
 * event handlers, forms, frames, objects, media, and any address outside
 * the book. Structure, classes and ids stay, because they are what the
 * book's formatting hangs on.
 *
 * Four things are rewritten on the way, each so the stored markup says
 * everything the reader and the text walk need without the rest of the
 * book to hand:
 *
 * - pictures lose `src` and carry `data-ew-img` = the key the image route
 *   stores them under (the reader sets the real address when it draws);
 * - links lead to a web address as written, or to `book:path#id`, a place
 *   in the book (parse.ts resolves those to a chapter and an offset);
 * - a note reference carries its note's words in `data-ew-note`, so the
 *   walk knows it for a reference without the notes file;
 * - a formula carries what it says aloud in `alttext`, read from its
 *   structure here, once. The walk reads the attribute, so the reader's
 *   offsets match the upload's whatever the wording later becomes, and a
 *   book stored before this keeps the words its audio was made from.
 *
 * Runs in the browser (it needs a DOM), at upload.
 */

/** Longest note carried on its reference; the same bound collectNotes reads. */
const MAX_NOTE_CHARS = 3000

/** Longest reading stored on a formula. */
const MAX_SPOKEN_MATH_CHARS = 2000
/** Alt text that is the formula's source (TeX, as converters leave it), not words to say. */
const TEX_ALT = /[\\{}^_]|not available/i

const FORBID_TAGS = [
  'script', 'style', 'link', 'meta', 'base', 'noscript', 'template',
  'form', 'input', 'button', 'select', 'option', 'optgroup', 'textarea', 'label', 'fieldset', 'output',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal',
  'audio', 'video', 'source', 'track', 'canvas', 'dialog',
  'foreignobject', 'use', 'animate', 'animatemotion', 'animatetransform', 'set',
]

const FORBID_ATTR = [
  'src', 'srcset', 'href', 'xlink:href', 'action', 'formaction', 'background', 'poster',
  'color', 'bgcolor', 'face', 'size', 'link', 'vlink', 'alink', 'text', 'contenteditable', 'tabindex',
]

/** What a link may point at once cleaned: the web, mail, or a place in this book. */
const KEPT_LINK = /^(https?:\/\/|mailto:|book:)/i

export type CleanContext = {
  /** This section's key: its manifest path for an EPUB, its index otherwise. */
  docKey: string
  /** A picture's key from its `src` as written, or null to drop it. */
  imageKey: (src: string) => string | null
  /**
   * A link as written, resolved: a web address unchanged, a place in the
   * book as `book:path#id`, or null for anything else.
   */
  linkTarget: (href: string) => string | null
  /** The note a reference opens, by its href as written, if the book has one. */
  noteFor: (href: string) => string | undefined
}

export type CleanSection = {
  /** The body's contents, cleaned, as HTML. */
  html: string
  /** The body's classes, which the stored part carries in its place. */
  bodyClass: string
}

/**
 * The section's body in an HTML document, wherever it was parsed.
 *
 * foliate hands EPUB sections over as XHTML parsed as XML. Serialised from
 * there an empty `<div/>` stays self-closed, which an HTML parser reads as
 * an open tag - every element after it lands inside it. Imported into an
 * HTML document first, it serialises the way the reader will parse it.
 */
export function htmlBodyOf(doc: Document): HTMLElement {
  const html = document.implementation.createHTMLDocument('')
  const body = doc.querySelector('body') ?? doc.documentElement
  for (const child of Array.from(body?.childNodes ?? [])) html.body.append(html.importNode(child, true))
  const cls = body?.getAttribute('class')
  if (cls) html.body.setAttribute('class', cls)
  return html.body
}

/** The stylesheets a section refers to (`<link rel=stylesheet>`) and holds (`<style>`). */
export function stylesOf(doc: Document): { hrefs: string[]; inline: string[] } {
  const hrefs: string[] = []
  const inline: string[] = []
  for (const el of Array.from(doc.querySelectorAll('link, style'))) {
    if (el.localName === 'style') inline.push(el.textContent ?? '')
    else if (/\bstylesheet\b/i.test(el.getAttribute('rel') ?? '')) {
      const href = el.getAttribute('href')
      if (href) hrefs.push(href)
    }
  }
  return { hrefs, inline }
}

/** Cleans a section's body (from htmlBodyOf) in place, then sanitises it to HTML. */
export function cleanSection(body: HTMLElement, ctx: CleanContext): CleanSection {
  const bodyClass = (body.getAttribute('class') ?? '').replace(/[^\w\s-]/g, '').trim()

  for (const img of Array.from(body.querySelectorAll('img'))) {
    const src = img.getAttribute('src')
    const key = src ? ctx.imageKey(src) : null
    if (!key) {
      img.remove()
      continue
    }
    img.setAttribute('data-ew-img', key)
  }
  for (const image of Array.from(body.querySelectorAll('image'))) {
    const src = image.getAttribute('href') ?? image.getAttribute('xlink:href')
    const key = src ? ctx.imageKey(src) : null
    if (key) image.setAttribute('data-ew-img', key)
    else image.remove()
  }

  for (const a of Array.from(body.querySelectorAll('a[href]'))) {
    const written = a.getAttribute('href') ?? ''
    // Before the href is rewritten: the note is found by the href as written.
    if (isNoteRef(a as unknown as WEl)) {
      const note = ctx.noteFor(written)
      if (note) a.setAttribute('data-ew-note', note.slice(0, MAX_NOTE_CHARS))
    }
    const target = ctx.linkTarget(written)
    if (target) a.setAttribute('data-ew-href', target)
  }

  for (const math of Array.from(body.querySelectorAll('math'))) {
    // Words the book wrote for the formula are the author's; ours stand in only where there are none.
    const alt = (math.getAttribute('alttext') ?? '').trim()
    if (alt && !TEX_ALT.test(alt)) continue
    const spoken = speakMath(math as unknown as WEl).slice(0, MAX_SPOKEN_MATH_CHARS)
    if (spoken) math.setAttribute('alttext', spoken)
  }

  for (const el of Array.from(body.querySelectorAll('[style]'))) {
    const kept = cleanDeclarations(el.getAttribute('style') ?? '')
    if (kept) el.setAttribute('style', kept)
    else el.removeAttribute('style')
  }

  return { html: sanitizeMarkup(body.innerHTML), bodyClass }
}

/**
 * The sanitiser both ends share: the upload cleaning a section, and the
 * reader cleaning stored markup again before it sets it in the page (the
 * server keeps what the browser sent, so the reader does not take it on
 * trust). Links to keep travel as `data-ew-href`.
 */
export function sanitizeMarkup(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, mathMl: true },
    FORBID_TAGS,
    FORBID_ATTR,
    // epub:type is how a book marks its notes and asides; alttext is what a
    // formula says aloud. Both are words the walk reads.
    ADD_ATTR: ['epub:type', 'alttext'],
    ALLOW_DATA_ATTR: true,
    // The default URI check stays on: every attribute that could load
    // something is forbidden above, and the one link kept (data-ew-href) is
    // checked again below. A tighter pattern here would also judge plain
    // values - a colspan of 2, a class list - as addresses, and drop them.
  })

  // Back from the sanitiser, the rewritten links become real links again.
  // Only now: the sanitiser would have judged `book:` an unsafe scheme.
  const out = document.createElement('div')
  out.innerHTML = clean
  for (const a of Array.from(out.querySelectorAll('[data-ew-href]'))) {
    const target = a.getAttribute('data-ew-href') ?? ''
    a.removeAttribute('data-ew-href')
    if (a.localName === 'a' && KEPT_LINK.test(target)) a.setAttribute('href', target)
  }
  return out.innerHTML
}

/** Stored markup, sanitised again for the page (see sanitizeMarkup). */
export function sanitizeStored(html: string): string {
  // Parsed in a document of its own, which runs nothing and loads nothing.
  // An element of the page's runs `<img onerror>` as soon as it is parsed,
  // attached or not, and nothing here is clean yet.
  const holder = document.implementation.createHTMLDocument('').createElement('div')
  holder.innerHTML = html
  for (const a of Array.from(holder.querySelectorAll('a[href]'))) {
    a.setAttribute('data-ew-href', a.getAttribute('href') ?? '')
    a.removeAttribute('href')
  }
  return sanitizeMarkup(holder.innerHTML)
}

/** A part of a chapter as stored: one section, or the stretch of one between two contents entries. */
export function partHtml(inner: string, bodyClass: string): string {
  return `<section class="${[PART_CLASS, bodyClass].filter(Boolean).join(' ')}">${inner}</section>`
}

/**
 * The cleaned body cut at the contents list's anchors.
 *
 * `cuts` are element ids in reading order; each piece runs from one anchor
 * (or the start) to the next (or the end). A cut inside a paragraph splits
 * it, the way the text is split: both halves keep their element, so the
 * book's formatting holds on either side.
 */
export function cutAt(html: string, cuts: string[]): { from: string | null; html: string }[] {
  if (cuts.length === 0) return [{ from: null, html }]
  const root = document.createElement('div')
  root.innerHTML = html
  const marks = cuts
    .map((id) => ({ id, el: root.querySelector(`[id="${CSS.escape(id)}"]`) }))
    .filter((m): m is { id: string; el: Element } => m.el !== null)
    // In the order they stand in the section, whatever order they were asked in.
    .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  const pieces: { from: string | null; html: string }[] = []
  const serialise = (range: Range): string => {
    const holder = document.createElement('div')
    holder.append(range.cloneContents())
    return holder.innerHTML
  }
  const range = document.createRange()
  range.setStart(root, 0)
  let from: string | null = null
  for (const mark of marks) {
    range.setEndBefore(mark.el)
    pieces.push({ from, html: serialise(range) })
    range.setStartBefore(mark.el)
    from = mark.id
  }
  range.setEnd(root, root.childNodes.length)
  pieces.push({ from, html: serialise(range) })
  return pieces
}
