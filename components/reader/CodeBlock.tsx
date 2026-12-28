'use client'

import { useEffect, useRef, useState } from 'react'
import { MAX_HIGHLIGHT_CHARS, isVerse, loadHighlighter } from '@/lib/reader/code-highlight'

/**
 * A program listing from the book, set as printed: monospace, its own line
 * breaks and indentation, scrolling sideways rather than wrapping (a wrapped
 * line of code reads as two statements).
 *
 * Coloured once it comes near the screen. The highlighter is a separate
 * chunk, fetched the first time any listing is about to be seen, so a novel
 * never downloads it. Until then, and if it fails, the listing is plain
 * text - which is complete on its own; colour is only a help.
 *
 * Never narrated (lib/text/prepare.ts cuts it into chunks of its own that
 * are stored unspoken), so it takes no part in read-along.
 */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const ref = useRef<HTMLElement>(null)
  const [html, setHtml] = useState<string | null>(null)
  const verse = isVerse(code, lang)

  useEffect(() => {
    const el = ref.current
    if (!el || code.length > MAX_HIGHLIGHT_CHARS || typeof IntersectionObserver === 'undefined') return
    let cancelled = false
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        void loadHighlighter()
          .then((hljs) => {
            if (cancelled) return
            // hljs escapes the source itself, so its output is safe to set.
            const result =
              lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }) : hljs.highlightAuto(code)
            setHtml(result.value)
          })
          .catch(() => {})
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(el)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [code, lang])

  // A poem or letter the book set in <pre>: its line breaks, as the book's text.
  if (verse) {
    return (
      <pre className="my-5 whitespace-pre-wrap break-words text-[1.125rem] leading-[1.7] text-ink [font-family:var(--reading-face,var(--font-literata))]">
        {code}
      </pre>
    )
  }

  return (
    <pre
      className="code-listing relative my-5 overflow-x-auto rounded-control border border-rule bg-ground-sunk px-4 py-3 font-mono text-[0.8125rem] leading-[1.6] text-ink [tab-size:4]"
      data-lang={lang}
    >
      {html !== null ? (
        <code ref={ref} className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code ref={ref}>{code}</code>
      )}
    </pre>
  )
}
