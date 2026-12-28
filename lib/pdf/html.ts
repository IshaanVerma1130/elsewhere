import type { Span } from './layout'
import type { Element } from './structure'

/**
 * A PDF's elements as the markup every other format arrives in.
 *
 * The reader shows a book from its own HTML and the text walk
 * (lib/book/text-walk.ts) reads that same HTML for the words, so a PDF
 * written out as plain semantic tags gets what an EPUB gets: headings,
 * lists, emphasis, listings and links, drawn and narrated by code that
 * already exists. Only tags the walk knows are written.
 *
 * Every word is escaped and the only attribute written is a link's address,
 * kept to web and mail addresses.
 */

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const LINK = /^(https?:\/\/|mailto:)/i

function inline(spans: Span[]): string {
  let out = ''
  for (const span of spans) {
    if (span.note) {
      // The shape the text walk knows a note by (isNoteRef): a link round a
      // raised marker, carrying the note's words. It is drawn, never narrated.
      out += `<a data-ew-note="${escape(span.note)}"><sup>${escape(span.text)}</sup></a>`
      continue
    }
    let html = escape(span.text)
    if (span.shift) html = `<${span.shift}>${html}</${span.shift}>`
    if (span.mono) html = `<code>${html}</code>`
    if (span.italic) html = `<em>${html}</em>`
    if (span.bold) html = `<strong>${html}</strong>`
    if (span.href && LINK.test(span.href)) html = `<a href="${escape(span.href)}">${html}</a>`
    out += html
  }
  return out
}

export function htmlOf(elements: Element[]): string {
  let out = ''
  for (const el of elements) {
    if ('code' in el) out += `<pre><code>${escape(el.code)}</code></pre>`
    else if ('key' in el) {
      // The reader sets the picture's address from its key when it draws (lib/book/clean.ts).
      // A picture of text is marked, so that the reader can set it right on a dark page (app/globals.css).
      out += `<figure${el.ink ? ' class="pdf-ink"' : ''}><img data-ew-img="${escape(el.key)}" alt="">${el.caption ? `<figcaption>${inline(el.caption)}</figcaption>` : ''}</figure>`
    } else if ('rows' in el) {
      const cell = (c: { spans: Span[]; header?: boolean; colspan?: number }) =>
        `<${c.header ? 'th' : 'td'}${c.colspan && c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}>${inline(c.spans)}</${c.header ? 'th' : 'td'}>`
      out += `<table>${el.caption ? `<caption>${inline(el.caption)}</caption>` : ''}${el.rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}</table>`
    } else if ('items' in el) out += `<${el.kind}>${el.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${el.kind}>`
    else out += `<${el.kind}>${inline(el.spans)}</${el.kind}>`
  }
  return out
}
