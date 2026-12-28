import { BRAND } from '@/lib/brand'

/**
 * The HTML part of every mail the app sends. The plain text stays the source
 * of truth: this only lays it out. Anything the reader wrote (a feedback
 * message, a refund reason, a page title) is escaped before it reaches the
 * markup, so the operator's inbox never renders it as HTML.
 */

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c])

/** Escapes a line, then turns any bare https link into a clickable one. */
function inline(line: string): string {
  return esc(line).replace(/https:\/\/[^\s<]+[^\s<.,;:)]/g, (url) => `<a href="${url}" style="color:#0b57d0">${url}</a>`)
}

/** A run of lines that all start with "- " is a list; any other run is a paragraph with line breaks. */
function block(run: string): string {
  const lines = run.split('\n')
  if (lines.every((l) => /^\s*- /.test(l))) {
    const items = lines.map((l) => `<li style="margin:0 0 6px">${inline(l.replace(/^\s*- /, ''))}</li>`).join('')
    return `<ul style="margin:0 0 16px;padding-left:22px">${items}</ul>`
  }
  return `<p style="margin:0 0 16px">${lines.map(inline).join('<br>')}</p>`
}

export function mailHtml(subject: string, text: string): string {
  // The reader's details sit after a line holding only "--", as the feedback and refund mails write them.
  const cut = text.indexOf('\n--\n')
  const body = cut === -1 ? text : text.slice(0, cut)
  const details = cut === -1 ? '' : text.slice(cut + 4).trim()

  const content = body
    .trim()
    .split(/\n\s*\n/)
    .map((run) => block(run.replace(/\s+$/, '')))
    .join('')

  const footer = details
    ? `<div style="margin-top:28px;padding-top:16px;border-top:1px solid #e4e2dc;font-size:13px;color:#6b6a66">${details
        .split('\n')
        .map(inline)
        .join('<br>')}</div>`
    : ''

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px 28px">
<div style="font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#6b6a66;margin:0 0 6px">${esc(BRAND.name)}</div>
<h1 style="font-size:20px;line-height:1.3;margin:0 0 20px;color:#1d1d1f">${esc(subject)}</h1>
<div style="font-size:15px;line-height:1.6;color:#1d1d1f">${content}</div>
${footer}
</div>
</body>
</html>`
}
