import { useTranslations } from 'next-intl'

/**
 * What the reader should know about a book that is not an ordinary ebook,
 * said once, quietly, above its first page: a PDF is read from its page
 * layout, and any scanned pages were left out; a comic is read, not
 * narrated. Plain words, no badge colour: it is information, not a state.
 */
export function FormatNote({ format, notice }: { format: 'pdf' | 'cbz'; notice: string | null }) {
  const t = useTranslations('reader')
  const lines =
    format === 'pdf'
      ? [
          t('formatNote.pdf'),
          ...(notice ? [notice] : []),
        ]
      : [t('formatNote.comic')]
  return (
    <aside
      data-format-note=""
      className="mb-8 border-l border-rule-strong pl-4 font-[family-name:var(--font-literata)] text-[15px] italic leading-relaxed text-ink-soft"
    >
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </aside>
  )
}
