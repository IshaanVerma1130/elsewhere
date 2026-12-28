import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { NOTES, noteNumber } from './notes'

/*
 * The Notes block above the footer. Each entry ends in a back-link to the
 * first reference (`#ref-{id}`), the way Apple's footnotes do. A server
 * component: the numbering is the browser's own ordered-list counter, which
 * matches noteNumber() because both follow NOTES order.
 */
export function LandingNotes() {
  const t = useTranslations('landing')
  return (
    <section
      aria-labelledby="notes-h"
      className="mx-auto max-w-3xl px-5 py-10 sm:px-8"
    >
      <h2 id="notes-h" className="font-band text-sm font-semibold text-ink">
        {t('notes.title')}
      </h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 font-text text-sm leading-relaxed text-ink-soft marker:text-ink-faint">
        {NOTES.map((note) => (
          <li key={note.id} id={`note-${note.id}`} className="scroll-mt-20">
            {note.id === 'compare'
              ? t.rich('notes.compare', {
                  date: t('compare.asOf'),
                  link: (c) => (
                    <a href="#compare-sources" className="underline underline-offset-2 hover:text-ink">
                      {c}
                    </a>
                  ),
                })
              : note.id === 'drm'
                ? t.rich('notes.drm', {
                    guide: (c) => (
                      <Link href="/guides/where-to-find-drm-free-ebooks" className="underline underline-offset-2 hover:text-ink">
                        {c}
                      </Link>
                    ),
                  })
                : t(`notes.${note.id}`)}{' '}
            <a
              href={`#ref-${note.id}`}
              aria-label={t('notes.back', { n: noteNumber(note.id) })}
              className="inline-block min-h-6 min-w-6 px-1 text-center text-ink-soft hover:text-reading focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              ↩︎
            </a>
          </li>
        ))}
      </ol>
    </section>
  )
}
